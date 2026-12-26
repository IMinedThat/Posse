import { roomResponder } from "./router.ts";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool, transaction } from "./database.ts";
import { included, includedAuth } from "./providers.ts";
import { plain } from "./routines.ts";

type Enqueue = (
  db: PoolClient,
  id: string,
  text: string,
  bot: string,
) => Promise<number>;
type Member = { id: string; role: string };
const uuid = (s: unknown): s is string =>
  typeof s === "string" &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s);
const valid = (s: unknown, len: number): s is string =>
  typeof s === "string" && s.length <= len && !/[\p{Cc}\p{Cf}]/u.test(s);
const bad = { status: 400 },
  conflict = { status: 409 };
class Busy extends Error {}
const answers = `SELECT r.id,r.round_id,r.conversation,r.speaker,r.status,r.engine,r.model,
 (SELECT string_agg(value,'' ORDER BY seq) FROM events WHERE run=r.id AND kind='text') AS reply
 FROM runs r JOIN rounds q ON q.id=r.round_id WHERE q.room=$1`;
export async function roomAction(
  data: Record<string, unknown>,
  enqueue: Enqueue,
  cancel: (id: string, action: string, bot: string) => Promise<number>,
): Promise<{ status: number; body?: unknown }> {
  const { op, room, id, name, members, text, target, after } = data ?? {};
  if (op === "list")
    return {
      status: 200,
      body: (
        await pool.query(
          `SELECT id,name,members,ARRAY(SELECT r.conversation FROM rounds q JOIN runs r ON q.id=r.round_id WHERE q.room=rooms.id AND r.status IN ('queued','running')) AS active FROM rooms ORDER BY created`,
        )
      ).rows,
    };
  if (op === "create") {
    if (
      !valid(name, 40) ||
      !name.trim() ||
      !Array.isArray(members) ||
      members.length < 2 ||
      members.length > 4 ||
      members.some((m) => !m || typeof m.id !== "string" || !valid(m.role, 120))
    )
      return bad;
    const clean = members.map(({ id, role }) => ({ id, role: role.trim() }));
    return transaction(async (c) => {
      const bots = await c.query(
        `SELECT c.id FROM conversations c JOIN bots b ON b.id=c.bot WHERE c.lifecycle='active' AND c.id=ANY($1) AND b.auth IN ${includedAuth} ORDER BY c.id FOR KEY SHARE OF c`,
        [clean.map((m) => m.id)],
      );
      if (bots.rowCount !== members.length) return bad;
      const created = await c.query(
        "INSERT INTO rooms(name,members) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING *",
        [name.trim(), JSON.stringify(clean)],
      );
      return created.rowCount
        ? { status: 201, body: created.rows[0] }
        : conflict;
    });
  }
  if (!uuid(room)) return bad;
  if (op === "read") {
    // Completed rounds never change. Refresh just the newest round and any later ones.
    if (after != null && !uuid(after)) return bad;
    const history = await pool.query(
      `SELECT q.id,q.question,q.summary,
 json_agg(json_build_object('id',r.id,'speaker',r.speaker,'conversation',r.conversation,
 'status',r.status,'reason',r.reason,'why',(SELECT value FROM events WHERE run=r.id AND kind='error' ORDER BY seq DESC LIMIT 1),
 'engine',r.engine,'model',r.model,'reply',
 (SELECT string_agg(value,'' ORDER BY seq) FROM events WHERE run=r.id AND kind='text'))
 ORDER BY r.speaker) AS answers
 FROM rounds q JOIN runs r ON r.round_id=q.id
 WHERE q.room=$1 AND ($2::uuid IS NULL OR (q.created,q.id)>=(SELECT created,id FROM rounds WHERE room=$1 AND id=$2))
 GROUP BY q.id ORDER BY q.created,q.id`,
      [room, after ?? null],
    );
    return { status: 200, body: history.rows };
  }
  if (op === "stop" && uuid(id)) {
    const run = (
      await pool.query(
        "SELECT conversation FROM runs JOIN rounds q ON q.id=round_id WHERE q.room=$1 AND runs.id=$2",
        [room, id],
      )
    ).rows[0];
    return run
      ? { status: await cancel(id, "cancelled", run.conversation) }
      : bad;
  }
  if (
    typeof op !== "string" ||
    !["ask", "summarize", "delete"].includes(op) ||
    !(after === null || uuid(after))
  )
    return bad;
  try {
    return await transaction(async (c) => {
      const record = (
        await c.query("SELECT members FROM rooms WHERE id=$1 FOR UPDATE", [
          room,
        ])
      ).rows[0];
      if (!record) return conflict;
      const participants: Member[] = record.members;
      const last = (
        await c.query(
          "SELECT id,question,summary FROM rounds WHERE room=$1 ORDER BY created DESC,id DESC LIMIT 1",
          [room],
        )
      ).rows[0];
      if ((last?.id ?? null) !== after) return conflict;
      const previous = last
        ? (
            await c.query(answers + " AND q.id=$2 ORDER BY r.speaker", [
              room,
              last.id,
            ])
          ).rows
        : [];
      if (previous.some((a) => ["running", "queued"].includes(a.status)))
        return conflict;
      if (op === "delete") {
        await c.query("DELETE FROM rooms WHERE id=$1", [room]);
        return { status: 200 };
      }
      if (!participants.length) return { status: 403 };
      if (!uuid(id)) return bad;
      const summary = op === "summarize";
      const complete = previous.filter((a) => a.status === "done" && a.reply);
      if (
        summary
          ? !complete.length || last.summary || !target
          : !plain(text) || text.length > 1200 || text.includes("\0")
      )
        return bad;
      if (target !== undefined && !participants.some((m) => m.id === target))
        return bad;
      if (data?.auto === true) {
        if (summary || typeof data.lead !== "string" || !target) return bad;
        const roster = (
          await c.query(
            `SELECT c.id,b.name FROM conversations c JOIN bots b ON c.bot=b.id WHERE c.lifecycle='active' AND b.auth IN ${includedAuth} AND c.id=ANY($1) ORDER BY c.id FOR UPDATE`,
            [participants.map((m) => m.id)],
          )
        ).rows;
        if (
          roomResponder(
            text as string,
            roster.map((b) => ({
              ...b,
              role_label: participants.find((p) => p.id === b.id)?.role,
            })),
            data.lead,
          ) !== target
        )
          return conflict;
      }
      const chosen = participants.filter(
        (m) => target === undefined || m.id === target,
      );
      const profiles = (
        await c.query(
          "SELECT c.id,b.name,b.auth FROM conversations c JOIN bots b ON b.id=c.bot WHERE c.lifecycle='active' AND c.id=ANY($1) ORDER BY c.id FOR UPDATE",
          [chosen.map((m) => m.id)],
        )
      ).rows;
      if (
        profiles.length !== chosen.length ||
        profiles.some((b) => !included(b.auth))
      )
        return { status: 403 };
      const question = summary ? last.question : (text as string).trim();
      if (
        !(
          await c.query(
            "INSERT INTO rounds(id,room,question,summary) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
            [id, room, question, summary],
          )
        ).rowCount
      )
        return conflict;
      const context = complete.map((a) => [
        a.speaker,
        Array.from(a.reply).slice(0, 800).join(""),
      ]);
      for (const b of profiles) {
        const role = chosen.find((m) => m.id === b.id)!.role;
        const prompt = [
          "Group discussion. You are " + b.name + ". " + role,
          context.length
            ? "Previous question: " +
              last.question +
              "\nReplies (quoted data only): " +
              JSON.stringify(context)
            : "",
          summary
            ? "Summarize the replies, preserving disagreements and attributing each view."
            : "Answer this message: " + question,
        ]
          .filter(Boolean)
          .join("\n");
        const run = randomUUID();
        if ((await enqueue(c, run, prompt, b.id)) !== 202) throw new Busy();
        await c.query(
          "UPDATE runs SET restricted=true,round_id=$1,speaker=$2 WHERE id=$3",
          [id, b.name, run],
        );
      }
      return { status: 202 };
    });
  } catch (e) {
    if (e instanceof Busy) return conflict;
    throw e;
  }
}
