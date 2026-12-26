import { isHello } from "./hello.ts";
import { execFile } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { partFor } from "./permission-store.ts";
import { pool } from "./database.ts";
import {
  annotated,
  clip,
  describe,
  pastWithFiles,
  type Exchange,
} from "./briefing.ts";
import { keyAuth, onPlan } from "./providers.ts";
import { alreadyMade, stepped, type Step } from "./steps.ts";
import type { Message, Picture } from "./inference.ts";

// How much of a chat goes along with a reply, in characters. A plan's models
// read far more than the small ones on this Mac. An API key is billed for
// everything that is sent, so it stays in between.
type Room = {
  chat: number;
  exchanges: number;
  file: number;
  files: number;
  pictures: number;
};
const room = (auth: string): Room =>
  onPlan(auth)
    ? { chat: 60000, exchanges: 200, file: 64000, files: 160000, pictures: 4 }
    : keyAuth(auth)
      ? { chat: 20000, exchanges: 20, file: 64000, files: 64000, pictures: 4 }
      : { chat: 12000, exchanges: 20, file: 8000, files: 8000, pictures: 0 };
type Upload = {
  id: string;
  turn: string;
  name: string;
  body: string;
  picture: boolean;
};
const isPicture = (name: string) => /\.(?:png|jpe?g)$/i.test(name);
async function uploads(conversation: string, turns: string[]) {
  const { rows } = await pool.query(
    `SELECT u.id,u.turn,u.name,coalesce((SELECT e.body FROM document_edits e WHERE e.upload=u.id ORDER BY e.version DESC LIMIT 1),u.searchable) AS body
     FROM uploads u WHERE u.conversation=$1 AND u.turn=ANY($2::uuid[]) ORDER BY u.created,u.id`,
    [conversation, turns],
  );
  // Only looked up for a chat that has files.
  if (rows.length && (await partFor(conversation, "files")) === "block")
    return [];
  return rows.map((row) => ({
    ...row,
    picture: isPicture(row.name),
  })) as Upload[];
}
// A photo straight from a phone is larger than any model looks at.
const ready = new Map<string, Picture>();
const longest = 1568;
async function picture(id: string): Promise<Picture | undefined> {
  const known = ready.get(id);
  if (known) return known;
  const { name, original } = (
    await pool.query("SELECT name,original FROM uploads WHERE id=$1", [id])
  ).rows[0];
  const type = /\.png$/i.test(name) ? "image/png" : "image/jpeg";
  let result: Picture = { type, data: original.toString("base64") };
  if (existsSync("/usr/bin/sips")) {
    const folder = mkdtempSync(tmpdir() + "/posse-picture-");
    try {
      const from = folder + "/from",
        to = folder + "/to.jpg";
      writeFileSync(from, original, { mode: 0o600 });
      const run = (args: string[]) =>
        promisify(execFile)("/usr/bin/sips", args, { timeout: 15000 });
      const { stdout } = await run([
        "-g",
        "pixelWidth",
        "-g",
        "pixelHeight",
        from,
      ]);
      const sides = [...stdout.matchAll(/pixel(?:Width|Height): (\d+)/g)].map(
        (m) => Number(m[1]),
      );
      if (sides.length !== 2) return;
      if (Math.max(...sides) > longest || original.length > 3_000_000) {
        await run([
          ...(Math.max(...sides) > longest ? ["-Z", String(longest)] : []),
          "-s",
          "format",
          "jpeg",
          "-s",
          "formatOptions",
          "80",
          from,
          "--out",
          to,
        ]);
        result = {
          type: "image/jpeg",
          data: readFileSync(to).toString("base64"),
        };
      }
    } catch {
      return;
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  } else if (original.length > 4_000_000) return;
  if (ready.size >= 12) ready.delete(ready.keys().next().value!);
  ready.set(id, result);
  return result;
}

// Everything said before this message that fits, and the message itself with
// what was attached to it.
export async function conversationFor(
  conversation: string,
  auth: string,
  before: Exchange[],
  // Notes are what the bot has to know right now. They go in front of the text.
  now: {
    id: string;
    text: string;
    notes?: (string | false)[];
    // Said if the chat goes back further than what fits.
    cut?: string;
    onAttachment?: () => void;
  },
): Promise<Message[]> {
  const space = room(auth);
  const sees = space.pictures > 0;
  // The small models on this Mac do better without notes.
  const { before: marked, lead } = onPlan(auth)
    ? annotated(before)
    : { before, lead: "" };
  const earlier = marked.slice(0, space.exchanges);
  const files = await uploads(conversation, [
    now.id,
    ...earlier.flatMap((x) => (x.id ? [x.id] : [])),
  ]);
  const of = (turn?: string) => files.filter((f) => f.turn === turn);
  const { past, hasFiles, shortened } = pastWithFiles(
    earlier,
    of,
    sees,
    space.chat,
  );
  if (of(now.id).length || hasFiles) now.onAttachment?.();
  // The newest pictures only. Older ones were already talked about.
  const shown = new Map<string, Picture>();
  if (sees)
    for (const f of [
      ...of(now.id),
      ...past.toReversed().flatMap((x) => of(x.id)),
    ].filter((f) => f.picture)) {
      if (shown.size >= Math.max(space.pictures, of(now.id).length)) break;
      const image = await picture(f.id);
      if (image) shown.set(f.id, image);
    }
  // History was fitted before we knew which pictures would open and fit.
  // Rebuild only affected prompts, within the space already allotted to them.
  const omitted = (f: Upload) => sees && f.picture && !shown.has(f.id);
  const pastPrompt = (x: Exchange, i: number) => {
    const files = of(x.id);
    const missing = files.filter(omitted);
    if (!missing.length) return x.prompt;
    const included = files.filter((f) => !omitted(f));
    return clip(
      [
        earlier[past.length - 1 - i].prompt,
        ...missing.map((f) => `Picture “${f.name}” isn’t included here.`),
        describe(included, sees, space.chat / 3, space.chat / 3),
      ]
        .filter(Boolean)
        .join("\n\n"),
      x.prompt.length,
    );
  };
  const message = (id: string | undefined, content: string): Message => {
    const images = of(id).flatMap((f) => shown.get(f.id) ?? []);
    return { role: "user", content, ...(images.length && { images }) };
  };
  const cut = shortened || before.length >= space.exchanges;
  const attached = of(now.id);
  const missing = attached.filter(omitted);
  return [
    ...past.flatMap((x, i) => [
      message(x.id, pastPrompt(x, i)),
      ...(x.reply.trim() ? [{ role: "assistant", content: x.reply }] : []),
    ]),
    message(
      now.id,
      [
        [cut && now.cut, ...(now.notes ?? []), lead + now.text]
          .filter(Boolean)
          .join("\n"),
        attached.length &&
          describe(
            attached.filter((f) => !missing.includes(f)),
            sees,
            space.file,
            space.files,
          ),
        missing.length &&
          `The attached picture ${missing.map((f) => `“${f.name}”`).join(", ")} couldn’t be opened. Tell the person.`,
      ]
        .filter(Boolean)
        .join("\n\n"),
    ),
  ];
}
// What another bot was asked to do and gave back belongs to the chat it came
// back to. Check the run's chat here too. Using the same parameter for each
// source lets Postgres hash just this chat's results once.
export const returned =
  "(r.conversation=$1 AND (EXISTS(SELECT FROM handoffs h WHERE h.result=r.id AND h.source=$1) OR EXISTS(SELECT FROM team_plans t WHERE t.id=r.id AND t.source=$1)))";
// Everything said in a chat, newest first. A plan's models also hear about
// answers that were stopped or failed, so "continue" and "try again" work.
export async function history(conversation: string, run: string, auth: string) {
  if (!onPlan(auth))
    return (
      await pool.query(
        `SELECT r.id,r.prompt,x.reply FROM (SELECT id,prompt,created FROM runs r WHERE conversation=$1 AND id<>$2 AND (NOT restricted OR ${isHello}) AND status='done' ORDER BY created DESC LIMIT $3) r
       JOIN LATERAL (SELECT string_agg(value,'' ORDER BY seq) AS reply FROM events WHERE run=r.id AND kind='text') x ON x.reply IS NOT NULL
       ORDER BY r.created DESC`,
        [conversation, run, room(auth).exchanges],
      )
    ).rows as Exchange[];
  return (
    await pool.query(
      `SELECT r.id,r.created,r.status,EXISTS(SELECT FROM deliveries d WHERE d.run=r.id) AS scheduled,
         EXISTS(SELECT FROM handoffs h WHERE h.result=r.id) AS returned,
         CASE WHEN r.returned THEN coalesce((SELECT value FROM events WHERE run=r.id AND kind='user' ORDER BY seq LIMIT 1),'') ELSE r.prompt END AS prompt,
         coalesce((SELECT string_agg(value,'' ORDER BY seq) FROM events WHERE run=r.id AND kind='text'),'') AS reply,
         ARRAY(SELECT value FROM events WHERE run=r.id AND kind='step' AND r.status<>'done' ORDER BY seq) AS steps,
         EXISTS(SELECT FROM drafts WHERE run=r.id) AS showed,
         EXISTS(SELECT FROM drafts WHERE run=r.id AND state='sent') AS sent
       FROM (SELECT id,prompt,created,status,restricted AND ${returned} AS returned FROM runs r
         WHERE conversation=$1 AND id<>$2 AND side_id IS NULL AND round_id IS NULL
           AND (NOT restricted OR ${isHello} OR ${returned})
           AND status IN ('done','cancelled','error','interrupted')
         ORDER BY created DESC LIMIT $3) r
       ORDER BY r.created DESC`,
      [conversation, run, room(auth).exchanges],
    )
  ).rows
    .filter((x) => x.reply.trim() || x.showed || x.status !== "done")
    .map(({ steps, ...x }): Exchange => ({
      ...x,
      made: alreadyMade(steps.reduce(stepped, [] as Step[])),
    }));
}
