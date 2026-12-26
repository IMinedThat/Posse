import type { PoolClient } from "pg";
import { pool, transaction } from "./database.ts";
import type { Draft, State } from "./drafts.ts";
import { requestsMail, type Shown } from "./mail-request.ts";
import type { Step } from "./steps.ts";

// The table behind drafts.ts. A chat that is cleared takes its emails along.
export const add = (
  draft: Pick<
    Draft,
    "id" | "run" | "step" | "account" | "action" | "args" | "written"
  >,
) =>
  pool.query(
    "INSERT INTO drafts(id,run,step,account,action,args,written) VALUES($1,$2,$3,$4,$5,$6,$7)",
    [
      draft.id,
      draft.run,
      draft.step,
      draft.account,
      draft.action,
      JSON.stringify(draft.args),
      draft.written ? JSON.stringify(draft.written) : null,
    ],
  );
// Its card never came up, because the reply had ended.
export const drop = (id: string) =>
  pool.query("DELETE FROM drafts WHERE id=$1", [id]);
export const find = async (chat: string, id: string) =>
  (
    await pool.query(
      "SELECT d.* FROM drafts d JOIN runs r ON r.id=d.run WHERE r.conversation=$1 AND d.id=$2",
      [chat, id],
    )
  ).rows[0] as Draft | undefined;
// The latest ones in a chat, newest first.
export const latest = async (chat: string) =>
  (
    await pool.query(
      "SELECT d.* FROM drafts d JOIN runs r ON r.id=d.run WHERE r.conversation=$1 ORDER BY d.created DESC,d.step DESC LIMIT 30",
      [chat],
    )
  ).rows as Draft[];
// The latest ones from before this reply, newest first, and whether the person
// had asked for them. Only what Posse wrote down then says so.
export async function shown(chat: string, reply: string): Promise<Shown[]> {
  const { rows } = await pool.query(
    `SELECT d.*,r.prompt,
       (SELECT value FROM events e WHERE e.run=d.run AND e.kind='step' AND
         CASE WHEN e.kind='step' THEN e.value::jsonb->>'n'=d.step::text
           AND e.value::jsonb->>'state'='draft' END ORDER BY e.seq LIMIT 1) AS first,
       NOT EXISTS(SELECT FROM runs x,runs now WHERE now.id=$2 AND x.id<>now.id
         AND x.conversation=r.conversation AND x.status='done'
         AND x.side_id IS NULL AND x.round_id IS NULL AND x.team_task IS NULL
         AND x.created>r.created AND x.created<now.created) AS last
     FROM drafts d JOIN runs r ON r.id=d.run
     WHERE r.conversation=$1 AND r.id<>$2
     ORDER BY d.created DESC,d.step DESC LIMIT 30`,
    [chat, reply],
  );
  return rows.map(({ prompt, first, last, ...draft }) => {
    const { why, requested }: Partial<Step> = JSON.parse(first ?? "{}");
    return {
      draft,
      suggested: !!why,
      // Nothing was written down before there was a place for it.
      requested: requested ?? (!why && requestsMail(prompt)),
      last,
    };
  });
}
// All that wait, in every chat.
export const waiting = async () =>
  (await pool.query("SELECT * FROM drafts WHERE state='open' ORDER BY created"))
    .rows as Draft[];

// What is new about a step, with the number that names this version of its card.
const news = async (c: PoolClient, { run, step }: Draft, about: object) =>
  Number(
    (
      await c.query(
        "INSERT INTO events(run,kind,value) VALUES($1,'step',$2) RETURNING seq",
        [run, JSON.stringify({ n: step, ...about })],
      )
    ).rows[0].seq,
  );
// Changes one and tells its card, or does neither. What the card hears can
// depend on how the email is by then. This gives that, and the card's number.
const tell = (
  draft: Draft,
  about: Partial<Step> | ((now: Draft) => Partial<Step>),
  change: (c: PoolClient) => Promise<{ rows: Draft[] }>,
) =>
  transaction(async (c) => {
    // Whatever is added to a reply waits for its turn there first.
    await c.query("SELECT FROM runs WHERE id=$1 FOR UPDATE", [draft.run]);
    const [now] = (await change(c)).rows;
    if (!now) return undefined;
    const said = typeof about === "function" ? about(now) : about;
    return { now, revision: await news(c, draft, said) };
  });
const latestNews = `(SELECT seq FROM events WHERE run=d.run AND kind='step'
  AND value::jsonb->>'n'=d.step::text ORDER BY seq DESC LIMIT 1)`;
const whole = (revision: unknown) =>
  typeof revision === "number" &&
  Number.isSafeInteger(revision) &&
  revision > 0 &&
  revision <= 2147483647
    ? revision
    : null;
// Moves one on. Two answers can come at once and only the first finds it as it
// was. Sending is about exactly the words that were read, so only then are they
// written down again.
export const move = (
  draft: Draft,
  from: State,
  to: State,
  about: Partial<Step>,
  revision?: unknown,
) =>
  tell(draft, about, (c) =>
    to === "sending"
      ? c.query(
          // The run lock above also serializes edits and mailbox changes. An
          // old Send must never apply to new words, a new From address or a
          // reopened card.
          `UPDATE drafts d SET state='sending',args=$3,changed=now(),
             written=CASE WHEN args=$3::jsonb THEN written ELSE coalesce(written,args) END
           WHERE id=$1 AND state=$2 AND account IS NOT DISTINCT FROM $4
             AND $5::integer=${latestNews} RETURNING *`,
          [
            draft.id,
            from,
            JSON.stringify(draft.args),
            draft.account,
            whole(revision),
          ],
        )
      : c.query(
          "UPDATE drafts SET state=$3,changed=now() WHERE id=$1 AND state=$2 RETURNING *",
          [draft.id, from, to],
        ),
  );
// The mailbox it goes out from is another one, or something about it changed.
export const seat = (
  draft: Draft,
  account: string | null,
  about: (now: Draft) => Partial<Step>,
) =>
  tell(draft, about, (c) =>
    c.query(
      "UPDATE drafts SET account=$2 WHERE id=$1 AND state='open' RETURNING *",
      [draft.id, account],
    ),
  );
// A discarded one waits on its card again, with the words it had then. This only
// counts for the card they saw it discarded on. Its news is a new version, so a
// Send that was pressed before can't be about it.
export const reopen = (
  draft: Draft,
  account: string | null,
  about: Partial<Step>,
  revision: unknown,
) =>
  tell(draft, about, (c) =>
    c.query(
      `UPDATE drafts d SET state='open',account=$2,changed=now()
       WHERE id=$1 AND state='discarded' AND $3::integer=${latestNews} RETURNING *`,
      [draft.id, account, whole(revision)],
    ),
  );
// The person changed something on its card. This only counts if it was still as
// `draft` says. Whoever saw the card right before this has now seen all of it,
// and `current` says whether that was the version given.
export const edit = (
  draft: Draft,
  args: Draft["args"],
  about: (now: Draft) => Partial<Step>,
  revision: unknown,
) =>
  transaction(async (c) => {
    await c.query("SELECT FROM runs WHERE id=$1 FOR UPDATE", [draft.run]);
    const {
      rows: [{ seq } = { seq: undefined }],
    } = await c.query(`SELECT ${latestNews} AS seq FROM drafts d WHERE id=$1`, [
      draft.id,
    ]);
    const {
      rows: [now],
    } = await c.query(
      `UPDATE drafts SET args=$2,written=coalesce(written,args),changed=now()
       WHERE id=$1 AND state='open' AND args=$3::jsonb RETURNING *`,
      [draft.id, JSON.stringify(args), JSON.stringify(draft.args)],
    );
    if (!now) return undefined;
    // Only the newest words stay, not everything that was typed on the way. Each
    // of these has all there is to say about the boxes.
    await c.query(
      `DELETE FROM events WHERE run=$1 AND kind='step' AND
       CASE WHEN kind='step' THEN value::jsonb->>'n'=$2 AND value::jsonb ? 'edited' END`,
      [draft.run, String(draft.step)],
    );
    return {
      now: now as Draft,
      revision: await news(c, draft, { edited: true, ...about(now) }),
      current: Number(seq) === whole(revision),
    };
  });
