import { patterns, dismissPattern } from "./patterns.ts";
import { pool, transaction } from "./database.ts";
import { separately } from "./separately.ts";
import { included, includedAuth } from "./providers.ts";
import { plain } from "./routines.ts";
import type { PoolClient } from "pg";
export async function followups(
  bot: string,
  input: Record<string, unknown>,
): Promise<{ status: number; body?: unknown }> {
  const { id, op, text, generation, revision } = input;
  if (op === "suggest")
    return {
      status: 200,
      body: { suggestion: (await patterns(bot, false))[0] },
    };
  if (op === "dismiss" && typeof id === "string")
    return dismissPattern(bot, id);
  if (op === "list")
    return {
      status: 200,
      body: {
        items: (
          await pool.query(
            "SELECT id,prompt,blocked FROM followups WHERE conversation=$1 ORDER BY created",
            [bot],
          )
        ).rows,
      },
    };
  if (
    typeof id !== "string" ||
    !/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.test(id)
  )
    return { status: 400 };
  if (op === "cancel")
    return {
      status: (
        await pool.query(
          "DELETE FROM followups WHERE conversation=$1 AND id=$2",
          [bot, id],
        )
      ).rowCount
        ? 200
        : 409,
    };
  if (
    op !== "queue" ||
    !plain(text) ||
    !Number.isSafeInteger(generation) ||
    !Number.isSafeInteger(revision)
  )
    return { status: 400 };
  return transaction(async (c) => {
    const valid = await c.query(
      `SELECT FROM conversations c JOIN bots b ON c.bot=b.id WHERE c.id=$1 AND c.generation=$2 AND b.identity_revision=$3 AND c.lifecycle='active' AND b.auth IN ${includedAuth} FOR UPDATE`,
      [bot, generation, revision],
    );
    if (!valid.rowCount) return { status: 409 };
    const added = await c.query(
      `INSERT INTO followups(id,conversation,generation,revision,prompt)
 SELECT $1,$2,$3,$4,$5 WHERE NOT EXISTS(SELECT FROM runs WHERE id=$1)
 AND (SELECT count(*) FROM followups WHERE conversation=$2)<10 ON CONFLICT DO NOTHING`,
      [id, bot, generation, revision, text.trim()],
    );
    return { status: added.rowCount ? 201 : 409 };
  });
}
export async function drain(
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
  const pending = await pool.query(
    "SELECT DISTINCT conversation FROM followups WHERE NOT blocked",
  );
  await separately(
    pending.rows,
    ({ conversation }) =>
      transaction(async (c) => {
        const bot = (
          await c.query(
            "SELECT c.generation,b.identity_revision,b.auth FROM conversations c JOIN bots b ON c.bot=b.id WHERE c.id=$1 AND c.lifecycle='active' FOR UPDATE SKIP LOCKED",
            [conversation],
          )
        ).rows[0];
        if (!bot) return;
        const item = (
          await c.query(
            "SELECT * FROM followups WHERE conversation=$1 ORDER BY created LIMIT 1 FOR UPDATE",
            [conversation],
          )
        ).rows[0];
        if (!item || item.blocked) return;
        if (
          (
            await c.query(
              "SELECT FROM runs WHERE conversation=$1 AND status IN ('queued','running','review','writing','coordinating')",
              [conversation],
            )
          ).rowCount
        )
          return;
        if (
          !included(bot.auth) ||
          bot.generation !== item.generation ||
          bot.identity_revision !== item.revision ||
          Date.now() - item.created.getTime() > 3600000
        ) {
          await c.query(
            "UPDATE followups SET blocked=true WHERE conversation=$1",
            [conversation],
          );
          return;
        }
        if (
          (await enqueue(
            c,
            item.id,
            item.prompt,
            conversation,
            item.generation,
            undefined,
            item.revision,
          )) === 202
        )
          await c.query("DELETE FROM followups WHERE id=$1", [item.id]);
      }),
    "Queued messages",
  );
}
