import { catalog } from "./models.ts";
import { pool, transaction } from "./database.ts";
import { plain } from "./routines.ts";
import type { PoolClient } from "pg";
const uuid = (s: unknown): s is string =>
  typeof s === "string" &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}-){1}[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(
    s,
  );
export async function threads(
  bot: string,
  input: Record<string, unknown>,
  enqueue: (
    c: PoolClient,
    id: string,
    text: string,
    bot: string,
    generation: number,
    revision: undefined,
    identity: number,
  ) => Promise<number>,
) {
  const { op, id, anchor, thread, text, generation, revision } = input;
  if (op === "list")
    return {
      status: 200,
      body: {
        items: (
          await pool.query(
            `SELECT t.id,t.name,t.anchor,
             (SELECT r.id::text || ':' || r.status FROM runs r
              WHERE r.side_id=t.id AND r.conversation=t.conversation
              ORDER BY r.created DESC,r.id DESC LIMIT 1) AS latest
             FROM side_threads t WHERE t.conversation=$1 ORDER BY t.created DESC`,
            [bot],
          )
        ).rows,
      },
    };
  if (!uuid(thread)) return { status: 400 };
  if (op === "rename") {
    const { name, previous } = input;
    if (
      typeof name !== "string" ||
      !name.trim() ||
      name.length > 80 ||
      /[\p{Cc}\p{Cf}]/u.test(name) ||
      typeof previous !== "string"
    )
      return { status: 400 };
    const updated = await pool.query(
      "UPDATE side_threads SET name=$1 WHERE id=$2 AND conversation=$3 AND name=$4 AND EXISTS(SELECT FROM conversations WHERE id=$3 AND lifecycle='active')",
      [name.trim(), thread, bot, previous],
    );
    return { status: updated.rowCount ? 200 : 409 };
  }
  if (op === "read") {
    const rows = (
      await pool.query(
        `SELECT r.id,r.status,r.prompt,r.model,r.selection,r.id=ANY(t.context_ids) AS anchor,(SELECT string_agg(value,'' ORDER BY seq) FROM events WHERE run=r.id AND kind='text') AS reply FROM runs r JOIN side_threads t ON t.conversation=r.conversation AND (r.side_id=t.id OR r.id=ANY(t.context_ids)) WHERE t.id=$1 AND r.conversation=$2 ORDER BY r.created`,
        [thread, bot],
      )
    ).rows;
    return { status: 200, body: { items: rows } };
  }
  if (
    !uuid(id) ||
    !plain(text) ||
    !Number.isSafeInteger(generation) ||
    !Number.isSafeInteger(revision) ||
    (anchor != null && !uuid(anchor))
  )
    return { status: 400 };
  return transaction(async (c) => {
    if (
      !(
        await c.query(
          "SELECT FROM conversations c JOIN bots b ON c.bot=b.id WHERE c.id=$1 AND c.lifecycle='active' AND b.auth='none' FOR UPDATE",
          [bot],
        )
      ).rowCount
    )
      return { status: 403 };
    if (op === "start") {
      if (
        anchor &&
        !(
          await c.query(
            "SELECT FROM runs WHERE conversation=$1 AND id=$2 AND side_id IS NULL AND round_id IS NULL AND status='done' AND (NOT $3::boolean OR (NOT restricted AND tool_request IS NULL AND model IS NOT NULL))",
            [bot, anchor, input.rewind === true],
          )
        ).rowCount
      )
        return { status: 409 };
    } else if (
      op !== "reply" ||
      !(
        await c.query(
          "SELECT FROM side_threads WHERE id=$1 AND conversation=$2",
          [thread, bot],
        )
      ).rowCount
    )
      return { status: 409 };
    let reviewer: string | undefined;
    if (input.review === true) {
      if (op !== "start" || !anchor || input.rewind === true)
        return { status: 400 };
      const original = (
        await c.query(
          "SELECT model FROM runs WHERE conversation=$1 AND id=$2 AND status='done' AND auth='none' AND NOT restricted AND model IS NOT NULL",
          [bot, anchor],
        )
      ).rows[0];
      if (!original) return { status: 409 };
      reviewer = catalog().find(
        (m) => m.installed && m.id !== original.model,
      )?.id;
      if (!reviewer) return { status: 409 };
    }
    const status = await enqueue(
      c,
      id,
      reviewer
        ? "Independently review the preceding answer. Identify mistakes, flag uncertainty and suggest a correction. Stop after one pass. Criteria: " +
            text.trim()
        : text.trim(),
      bot,
      Number(generation),
      undefined,
      Number(revision),
    );
    if (status !== 202) return { status: 409 };
    if (reviewer)
      await c.query(
        "UPDATE runs SET model=$2,fixed_model=true,selection='Independent review' WHERE id=$1",
        [id, reviewer],
      );
    if (op === "start") {
      const context =
        anchor && input.rewind === true
          ? (
              await c.query(
                `SELECT r.id FROM runs r JOIN runs a ON a.id=$2 AND a.conversation=r.conversation
        WHERE r.conversation=$1 AND r.status='done' AND r.side_id IS NULL AND r.round_id IS NULL
        AND NOT r.restricted AND r.tool_request IS NULL AND r.model IS NOT NULL
        AND (r.created,r.id)<=(a.created,a.id) ORDER BY r.created DESC,r.id DESC LIMIT 6`,
                [bot, anchor],
              )
            ).rows.map((r) => r.id)
          : anchor
            ? [anchor]
            : [];
      if (anchor && !context.includes(anchor)) throw Error("Invalid rewind");
      await c.query(
        "INSERT INTO side_threads(id,conversation,anchor,name,context_ids) VALUES($1,$2,$3,$4,$5)",
        [thread, bot, anchor ?? null, text.slice(0, 80), context],
      );
    }
    await c.query("UPDATE runs SET side_id=$1,restricted=true WHERE id=$2", [
      thread,
      id,
    ]);
    return { status };
  });
}
export async function contextForSideThread(bot: string, thread: string) {
  return (
    await pool.query(
      `SELECT r.prompt,string_agg(e.value,'' ORDER BY e.seq) AS reply FROM runs r JOIN side_threads t ON t.conversation=r.conversation AND (r.side_id=t.id OR r.id=ANY(t.context_ids)) JOIN events e ON e.run=r.id AND e.kind='text' WHERE r.conversation=$1 AND t.id=$2 AND r.status='done' GROUP BY r.id ORDER BY r.created DESC LIMIT 6`,
      [bot, thread],
    )
  ).rows;
}
