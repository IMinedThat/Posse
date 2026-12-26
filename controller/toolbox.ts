import { pool } from "./database.ts";
import { returned } from "./context.ts";
import type { Going, Tool } from "./inference.ts";
import * as permissions from "./permission-store.ts";
import { currentLogin, read, usable } from "./integrations.ts";
import { host, listed } from "./official.ts";
import { words as about } from "./relevance.ts";

type Row = {
  id: string;
  revision: string;
  generation: number;
  provider: string;
  url: string;
  tool: string;
  account_alias: string;
  inputs: Record<string, any> | null;
};
const text = (description: string) => ({ type: "string", description });
const question = {
  type: "object",
  properties: { query: text("What to look for, in a few words") },
  required: ["query"],
  additionalProperties: false,
};
const nothing = { type: "object", properties: {}, additionalProperties: false };
const known: Record<string, { name: string; about: string }> = {
  clock: { name: "Clock", about: "Tells the date, time and time zone here" },
  docs: { name: "OpenAI Docs", about: "Searches the OpenAI developer guides" },
  learn: { name: "Microsoft Learn", about: "Searches Microsoft’s guides" },
  grafana: { name: "Grafana", about: "Finds dashboards by name" },
};
// What it was asked, without the names of its boxes.
const words = (args: Record<string, unknown>): [string, string][] => {
  const given = Object.values(args)
    .filter((x) => typeof x === "string" || typeof x === "number")
    .join(" · ");
  return given ? [["", given]] : [];
};
const titled = (tool: string) =>
  tool
    .replaceAll(/[-_]+/g, " ")
    .trim()
    .replace(/^./, (x) => x.toUpperCase());
const plain = (name: string) =>
  name.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");

// What the person added for this bot, as something its model can use itself.
// Every one of these only reads. Its inputs are the ones that were there when
// the person added it, so a publisher can't slip new wording to a bot later.
// Another bot that picked this one by itself only reaches what anyone can look
// up. It never gets to an account of the person's that it wasn't given.
export async function library(
  conversation: string,
  open = false,
  canReview = true,
): Promise<Tool[]> {
  const access = await permissions.partFor(conversation, "library");
  if (access === "block" || (!canReview && access === "ask")) return [];
  const added: Row[] = (
    await pool.query(
      `SELECT i.id,i.revision,i.generation,i.provider,i.url,i.tool,i.account_alias,i.inputs FROM integrations i JOIN conversations c ON c.id=i.conversation
       WHERE i.conversation=$1 AND i.enabled AND i.generation=c.generation AND ${usable} ORDER BY i.provider,i.url,i.tool,i.account_alias LIMIT 40`,
      [conversation],
    )
  ).rows;
  const rows = open
    ? added.filter(
        (row) =>
          !row.account_alias &&
          (["clock", "docs", "learn"].includes(row.provider) ||
            (row.provider === "custom" &&
              !!listed(row.url) &&
              !listed(row.url)!.account)),
      )
    : added;
  const taken = new Set<string>();
  // One service answers one question at a time.
  const turn = new Map<string, Promise<unknown>>();
  return rows.map((row) => {
    const entry = row.provider === "custom" ? listed(row.url) : undefined;
    const official = entry?.name ?? known[row.provider]?.name;
    const name = official ?? host(row.url).slice(0, 60);
    const service = row.account_alias ? name + " · " + row.account_alias : name;
    const base = plain(service + " " + row.tool).slice(0, 56);
    let id = base;
    for (let n = 2; taken.has(id); n++) id = base + "_" + n;
    taken.add(id);
    // Posse fills these in, so the model doesn't need to hear about them.
    const only = entry?.tool === row.tool ? entry : undefined;
    const filled = [
      ...Object.keys(only?.fixed ?? {}),
      ...Object.keys(only?.copy ?? {}),
    ];
    let parameters: Record<string, any> =
      row.provider === "custom"
        ? (row.inputs ?? { type: "object", properties: {} })
        : row.provider === "clock"
          ? nothing
          : question;
    if (filled.length && parameters.properties)
      parameters = {
        ...parameters,
        properties: Object.fromEntries(
          Object.entries(parameters.properties).filter(
            ([key]) => !filled.includes(key),
          ),
        ),
        required: (parameters.required ?? []).filter(
          (key: string) => !filled.includes(key),
        ),
      };
    const ask = async (args: Record<string, unknown>, signal: AbortSignal) => {
      const full = { ...args, ...only?.fixed };
      for (const [to, from] of Object.entries(only?.copy ?? {}))
        full[to] = args[from];
      const { output } = await read(
        conversation,
        {
          id: row.id,
          revision: row.revision,
          generation: row.generation,
          login: await currentLogin(pool, row.revision),
          args: full,
          query: typeof args.query === "string" ? args.query : "",
          byModel: true,
        },
        signal,
      );
      return output;
    };
    // The person's rules, right before each use.
    const allowed = async (signal: AbortSignal, going?: Going) => {
      const now = await permissions.requirePart(conversation, "library");
      if (now !== "ask") return;
      if (!canReview) throw new Error("Approval requires the bot’s chat.");
      await permissions.ask(
        conversation,
        {
          title: titled(row.tool),
          service,
          why: "You chose to be asked before this bot uses a tool from Marketplace.",
        },
        signal,
        going?.asks,
      );
      // It may have been turned off in the meantime.
      await permissions.requirePart(conversation, "library");
    };
    return {
      name: id,
      service,
      // An address someone typed doesn't belong in the list of bots.
      ...(!official && { step: `Using a tool · ${service}…` }),
      about: (args) => ({ title: titled(row.tool), asked: words(args) }),
      description: `${known[row.provider]?.about ?? only?.about ?? (entry ? `${entry.about} (${row.tool.replaceAll(/[-_]+/g, " ")})` : `${row.tool.replaceAll(/[-_]+/g, " ")} on ${name}`)}. Only reads.`,
      parameters,
      run(args, signal, going) {
        const result = (turn.get(row.id) ?? Promise.resolve())
          .catch(() => {})
          .then(() => allowed(signal, going))
          .then(() => ask(args, signal));
        turn.set(
          row.id,
          result.catch(() => {}),
        );
        return result;
      },
    };
  });
}

// Finds something said long ago in the same chat, past what a reply is given.
export function lookBack(conversation: string, run: string): Tool {
  return {
    name: "earlier_in_this_chat",
    service: "",
    step: "Looking back in this chat…",
    about: (args) => ({
      title: "Look back in this chat",
      asked: words({ words: args.words }),
    }),
    description:
      "Searches everything you and the person wrote in this chat, including messages from long ago that you weren’t given.",
    parameters: {
      type: "object",
      properties: {
        words: text("One to five words that would appear in the message"),
      },
      required: ["words"],
      additionalProperties: false,
    },
    async run(args) {
      const given = String(args.words ?? "").toLowerCase();
      const all = given.match(/[\p{L}\p{N}]{2,}/gu) ?? [];
      // “the” is in every message, so it finds nothing. Without its ending a
      // word also finds its plural.
      const telling = all.flatMap((w) => {
        const [root] = about(w);
        return root ? [w.startsWith(root) ? root : w] : [];
      });
      const words = [...new Set(telling.length ? telling : all)].slice(0, 8);
      if (!words.length) return "Say what to look for.";
      const { rows } = await pool.query(
        `SELECT * FROM (SELECT r.created,r.prompt,coalesce(string_agg(e.value,'' ORDER BY e.seq),'') AS reply FROM runs r LEFT JOIN events e ON e.run=r.id AND e.kind='text'
          WHERE r.conversation=$1 AND r.id<>$2 AND (NOT r.restricted OR ${returned}) AND r.status IN ('done','cancelled','error','interrupted') AND r.side_id IS NULL AND r.round_id IS NULL GROUP BY r.id) t
         ORDER BY (SELECT count(*) FROM unnest($3::text[]) w WHERE strpos(lower(t.prompt||' '||t.reply),w)>0) DESC,created DESC LIMIT 6`,
        [conversation, run, words],
      );
      const found = rows.filter((r) =>
        words.some((w) => (r.prompt + " " + r.reply).toLowerCase().includes(w)),
      );
      return found.length
        ? found
            .map((r) =>
              [
                r.created.toLocaleString("en-US", {
                  dateStyle: "long",
                  timeStyle: "short",
                }),
                "Person: " + around(r.prompt, words),
                "You: " + around(r.reply, words),
              ].join("\n"),
            )
            .join("\n\n")
        : "Nothing in this chat mentions that.";
    },
  };
}
// The part of a long message that has the words in it.
function around(body: string, words: string[]) {
  if (body.length <= 1200) return body;
  const at = Math.max(
    0,
    Math.min(
      ...words.map((w) => body.toLowerCase().indexOf(w)).filter((i) => i >= 0),
      body.length,
    ) - 400,
  );
  const from = at >= body.length - 400 ? 0 : at;
  return (from ? "… " : "") + body.slice(from, from + 1200) + " …";
}
