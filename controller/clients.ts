import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { pool, transaction } from "./database.ts";
import { plain } from "./routines.ts";
const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const scopes = ["status", "routines", "message", "notes"];
const bad = { status: 400 },
  denied = { status: 403 },
  conflict = { status: 409 };
type Input = Record<string, unknown>;
type Result = { status: number; body?: unknown };
const uuid = (s: unknown): s is string =>
  typeof s === "string" &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s);
export async function grants(bot: string, input: Input): Promise<Result> {
  const { op, id, label, hours, permissions, generation } = input;
  if (op === "list")
    return {
      status: 200,
      body: {
        items: (
          await pool.query(
            "SELECT id,label,scopes,expires,used FROM client_grants WHERE conversation=$1 AND expires>now() ORDER BY expires",
            [bot],
          )
        ).rows,
      },
    };
  if (op === "revoke" && uuid(id))
    return {
      status: (
        await pool.query(
          "DELETE FROM client_grants WHERE id=$1 AND conversation=$2",
          [id, bot],
        )
      ).rowCount
        ? 200
        : 404,
    };
  if (
    op !== "issue" ||
    typeof label !== "string" ||
    !label.trim() ||
    label.length > 60 ||
    /[\p{Cc}\p{Cf}]/u.test(label) ||
    !Array.isArray(permissions) ||
    !permissions.length ||
    permissions.length > scopes.length ||
    permissions.some((s) => !scopes.includes(s)) ||
    typeof hours !== "number" ||
    ![1, 24, 168].includes(hours) ||
    !Number.isSafeInteger(generation)
  )
    return bad;
  return transaction(async (c) => {
    const active = await c.query(
      "SELECT FROM conversations WHERE id=$1 AND generation=$2 AND lifecycle='active' FOR UPDATE",
      [bot, generation],
    );
    if (!active.rowCount) return conflict;
    await c.query(
      "DELETE FROM client_grants WHERE conversation=$1 AND expires<=now()",
      [bot],
    );
    const token = "ab_" + randomBytes(32).toString("base64url");
    const issued = await c.query(
      `INSERT INTO client_grants(conversation,generation,label,digest,scopes,expires)
   SELECT $1,$2,$3,$4,$5,now()+$6::integer*interval '1 hour' WHERE (SELECT count(*) FROM client_grants WHERE conversation=$1)<16 RETURNING id,expires`,
      [
        bot,
        generation,
        label.trim(),
        hash(token),
        [...new Set(permissions)],
        hours,
      ],
    );
    return issued.rowCount
      ? { status: 201, body: { ...issued.rows[0], token } }
      : { status: 429 };
  });
}
const spec = [
  ["status", "status", "Check whether this bot is busy."],
  [
    "routines",
    "routines",
    "List routine IDs, next times and enabled states. No instructions.",
  ],
  [
    "message",
    "message",
    "Submit a local, context-free task. Reuse the same request UUID on retry.",
  ],
  ["message", "result", "Read this grant's task status and answer."],
  ["notes", "pending_notes", "Inspect pending local note approvals."],
  ["notes", "decide_note", "Save or discard a pending local note."],
] as const;
type Enqueue = (
  c: PoolClient,
  id: string,
  text: string,
  bot: string,
  generation: number,
) => Promise<number>;
function toolsFor(permissions: string[]) {
  return spec
    .filter(([scope]) => permissions.includes(scope))
    .map(([, name, description]) => {
      const fields: Record<string, object> = {};
      if (["message", "result", "decide_note"].includes(name))
        fields.id = { type: "string", format: "uuid" };
      if (name === "message") fields.text = { type: "string", maxLength: 4000 };
      if (name === "decide_note") fields.approve = { type: "boolean" };
      return {
        name,
        description,
        inputSchema: {
          type: "object",
          properties: fields,
          required: Object.keys(fields),
          additionalProperties: false,
        },
        annotations: {
          readOnlyHint: !["message", "decide_note"].includes(name),
        },
      };
    });
}
type Grant = {
  id: string;
  conversation: string;
  generation: number;
  scopes: string[];
};
async function perform(
  c: PoolClient,
  g: Grant,
  op: unknown,
  args: Input,
  enqueue: Enqueue,
): Promise<Result> {
  const allowed = toolsFor(g.scopes).find((t) => t.name === op);
  if (!allowed) return denied;
  if (
    !args ||
    typeof args !== "object" ||
    Array.isArray(args) ||
    Object.keys(args).some((k) => !allowed.inputSchema.required.includes(k))
  )
    return bad;
  const { id, text, approve } = args,
    bot = g.conversation;
  if (op === "status")
    return {
      status: 200,
      body: {
        busy: !!(
          await c.query(
            "SELECT FROM runs WHERE conversation=$1 AND status IN ('queued','running','review','writing','coordinating') LIMIT 1",
            [bot],
          )
        ).rowCount,
      },
    };
  if (op === "routines")
    return {
      status: 200,
      body: {
        items: (
          await c.query(
            "SELECT id,enabled,due,zone,daily,days FROM routines WHERE conversation=$1 ORDER BY due",
            [bot],
          )
        ).rows,
      },
    };
  if (op === "pending_notes")
    return {
      status: 200,
      body: {
        items: (
          await c.query(
            "SELECT id,substr(prompt,7) AS note FROM runs WHERE conversation=$1 AND status='review' AND created>now()-interval '5 minutes' AND prompt LIKE '/save %' AND NOT EXISTS(SELECT FROM file_requests WHERE run=runs.id)",
            [bot],
          )
        ).rows,
      },
    };
  if (!uuid(id)) return bad;
  if (op === "decide_note") {
    if (typeof approve !== "boolean") return bad;
    const action = approve ? "saved" : "denied";
    const changed = await c.query(
      "UPDATE runs SET status=$3 WHERE conversation=$1 AND id=$2 AND status='review' AND created>now()-interval '5 minutes' AND prompt LIKE '/save %' AND NOT EXISTS(SELECT FROM file_requests WHERE run=runs.id) RETURNING substr(prompt,7) AS note",
      [bot, id, action],
    );
    if (!changed.rowCount) return conflict;
    if (approve)
      await c.query("INSERT INTO notes VALUES($1,$2)", [
        id,
        changed.rows[0].note,
      ]);
    await c.query("INSERT INTO events(run,kind,value) VALUES($1,$2,$3)", [
      id,
      action,
      approve ? changed.rows[0].note : "Note discarded",
    ]);
    return { status: 200, body: { id, status: action } };
  }
  const prior = (
    await c.query(
      `SELECT t.run,r.prompt,r.status,(SELECT string_agg(value,'' ORDER BY seq) FROM events WHERE run=t.run AND kind='text') AS answer
 FROM client_turns t LEFT JOIN runs r ON r.id=t.run AND r.conversation=$3 WHERE t.grant_id=$1 AND t.request_id=$2`,
      [g.id, id, bot],
    )
  ).rows[0];
  if (op === "result")
    return prior?.status
      ? {
          status: 200,
          body: { id, status: prior.status, answer: prior.answer },
        }
      : { status: 404 };
  if (op !== "message" || !plain(text) || text.includes("\0")) return bad;
  if (prior)
    return prior.prompt === text
      ? { status: 200, body: { id, status: prior.status } }
      : conflict;
  const run = randomUUID();
  const status = await enqueue(c, run, text, bot, g.generation);
  if (status !== 202) return { status };
  await c.query("UPDATE runs SET restricted=true WHERE id=$1", [run]);
  await c.query("INSERT INTO client_turns VALUES($1,$2,$3)", [g.id, id, run]);
  return { status, body: { id, status: "queued" } };
}
export async function clientRequest(
  token: string,
  body: Input,
  mcp: boolean,
  enqueue: Enqueue,
): Promise<Result> {
  if (!/^ab_[\w-]{43}$/.test(token)) return { status: 401 };
  if (!body || typeof body !== "object" || Array.isArray(body)) return bad;
  return transaction(async (c) => {
    const digest = hash(token);
    const active = await c.query(
      `SELECT FROM conversations c JOIN client_grants g ON g.conversation=c.id WHERE g.digest=$1 AND c.lifecycle='active' AND g.generation=c.generation FOR UPDATE OF c`,
      [digest],
    );
    if (!active.rowCount) return { status: 401 };
    const g = (
      await c.query(
        "UPDATE client_grants SET used=now() WHERE digest=$1 AND expires>clock_timestamp() RETURNING *",
        [digest],
      )
    ).rows[0] as Grant | undefined;
    if (!g) return { status: 401 };
    if (!mcp)
      return perform(c, g, body.op, (body.args ?? {}) as Input, enqueue);
    const { id, method, jsonrpc } = body,
      params = (body.params ?? {}) as Input;
    if (jsonrpc !== "2.0" || typeof method !== "string") return bad;
    if (id == null)
      return method.startsWith("notifications/") ? { status: 202 } : bad;
    if (typeof id !== "string" && !Number.isSafeInteger(id)) return bad;
    const reply = (result: unknown) => ({
      status: 200,
      body: { jsonrpc, id, result },
    });
    if (method === "initialize")
      return reply({
        protocolVersion: ["2025-03-26", "2025-06-18", "2025-11-25"].includes(
          String(params.protocolVersion),
        )
          ? params.protocolVersion
          : "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "Posse", version: "1.0.0" },
      });
    if (method === "ping") return reply({});
    if (method === "tools/list") return reply({ tools: toolsFor(g.scopes) });
    if (method !== "tools/call")
      return {
        status: 200,
        body: {
          jsonrpc,
          id,
          error: { code: -32601, message: "Method not found" },
        },
      };
    const response = await perform(
      c,
      g,
      params.name,
      (params.arguments ?? {}) as Input,
      enqueue,
    );
    return reply({
      isError: response.status >= 400,
      content: [
        {
          type: "text",
          text: JSON.stringify(response.body ?? { status: response.status }),
        },
      ],
    });
  });
}
