import { pool } from "./database.ts";
import { isHello } from "./hello.ts";

const uuid = (s: unknown): s is string =>
  typeof s === "string" &&
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s);
const active = "r.status IN ('coordinating','queued','running','writing')";
const unread =
  "r.status NOT IN ('coordinating','queued','running','writing','review') AND r.seen_status IS DISTINCT FROM r.status";
// Keep the newest unseen failure even when another run finishes between polls.
// No message content leaves the chat. A call card alone isn't a reply.
// Pick one row per chat before building JSON or checking for call text.
// Older successes need no event lookup, only failures share the cursor.
const ended = `(SELECT coalesce(jsonb_object_agg(l.conversation,
    jsonb_build_object('run',l.id,'status',l.status,'reason',l.reason,
      'seq',(SELECT max(seq) FROM events WHERE run=l.id AND kind=l.status),
      'silent',EXISTS(SELECT FROM events WHERE run=l.id AND kind='call')
        AND NOT EXISTS(SELECT FROM events WHERE run=l.id AND kind='text'),
      'failure',l.failure)),'{}')
  FROM (SELECT DISTINCT ON (r.conversation) r.conversation,r.id,r.status,r.reason,
    max((SELECT max(seq) FROM events WHERE run=r.id AND kind=r.status))
      FILTER (WHERE r.status IN ('error','expired','interrupted'))
      OVER (PARTITION BY r.conversation) AS failure
  FROM runs r JOIN conversations c ON c.id=r.conversation
  WHERE c.lifecycle='active' AND ${unread} AND r.side_id IS NULL AND r.round_id IS NULL AND r.status<>'schedule'
  ORDER BY r.conversation,r.changed DESC,r.id DESC) l)`;
const filters: Record<string, string> = {
  All: "true",
  Working: active,
  Review: "r.status='review'",
  Updates: unread,
  Issues: "r.status IN ('error','expired','interrupted')",
  Pinned: "r.pinned",
};
const bad = { status: 400 },
  stale = { status: 409 };

export async function tasks(
  data: Record<string, unknown>,
  cancel: (id: string, action: string, bot: string) => Promise<number>,
): Promise<{ status: number; body?: unknown }> {
  const {
    op,
    id,
    status,
    pinned,
    filter = "All",
    bot = "",
    query = "",
    before,
    through,
    source = "",
  } = data ?? {};
  if (op === "locate" && uuid(id)) {
    const row = (
      await pool.query(
        "SELECT r.id,r.conversation FROM runs r JOIN conversations c ON r.conversation=c.id WHERE r.id=$1 AND c.lifecycle='active' AND r.side_id IS NULL AND r.round_id IS NULL",
        [id],
      )
    ).rows[0];
    return row ? { status: 200, body: row } : { status: 404 };
  }
  if (op === "counts") {
    const counts =
      await pool.query(`SELECT count(*) FILTER(WHERE ${active})::int AS working,
 count(*) FILTER(WHERE r.status='review')::int AS review,
 coalesce(jsonb_object_agg(r.conversation,r.status) FILTER (WHERE r.status IN ('coordinating','queued','running','writing','review') AND r.round_id IS NULL),'{}') AS current,
 coalesce(jsonb_object_agg(r.conversation,r.id) FILTER (WHERE (${active} OR r.status='review') AND r.round_id IS NULL),'{}') AS "activeRuns",
 ${ended} AS ended,
 (SELECT coalesce(max(seq),0) FROM events)::float8 AS through,
 coalesce(array_agg(DISTINCT r.conversation) FILTER(WHERE ${unread} AND r.round_id IS NULL),'{}') AS updated,
 count(*) FILTER(WHERE ${unread})::int AS updates FROM runs r JOIN conversations c ON c.id=r.conversation WHERE r.side_id IS NULL AND c.lifecycle='active' AND (r.status IN ('coordinating','queued','running','writing','review') OR r.seen_status IS DISTINCT FROM r.status)`);
    return { status: 200, body: counts.rows[0] };
  }
  // Opening a bot's chat reads it up to the last event the window received. A
  // reply with anything newer stays unread.
  if (
    op === "read" &&
    typeof bot === "string" &&
    (["main", "scout"].includes(bot) || uuid(bot)) &&
    typeof through === "number" &&
    Number.isSafeInteger(through) &&
    through >= 0
  ) {
    const changed = await pool.query(
      `UPDATE runs r SET seen_status=r.status WHERE r.conversation=$1 AND r.side_id IS NULL AND r.round_id IS NULL
 AND ${unread} AND NOT EXISTS(SELECT FROM events e WHERE e.run=r.id AND e.seq>$2)`,
      [bot, through],
    );
    return { status: 200, body: { changed: changed.rowCount } };
  }
  if (op === "pin" && uuid(id) && typeof pinned === "boolean") {
    const result = await pool.query(
      "UPDATE runs SET pinned=$2 WHERE id=$1 AND pinned<>$2",
      [id, pinned],
    );
    return result.rowCount ? { status: 200 } : stale;
  }
  if (op === "seen") {
    const items = data.items;
    if (
      !Array.isArray(items) ||
      !items.length ||
      items.length > 100 ||
      items.some((x) => !uuid(x?.id) || typeof x.status !== "string")
    )
      return bad;
    // The caller can only acknowledge exactly the completed versions it saw.
    const changed = await pool.query(
      `UPDATE runs r SET seen_status=r.status FROM jsonb_to_recordset($1) AS item(id uuid,status text)
 WHERE r.id=item.id AND r.status=item.status AND ${unread}`,
      [JSON.stringify(items.map(({ id, status }) => ({ id, status })))],
    );
    return { status: 200, body: { changed: changed.rowCount } };
  }
  if (
    op === "stop" &&
    uuid(id) &&
    (status === "coordinating" || status === "queued" || status === "running")
  ) {
    const row = (
      await pool.query(
        "SELECT conversation FROM runs WHERE id=$1 AND status IN ('coordinating','queued','running')",
        [id],
      )
    ).rows[0];
    return row
      ? { status: await cancel(id, "cancelled", row.conversation) }
      : stale;
  }
  if (
    op !== "list" ||
    typeof filter !== "string" ||
    !Object.hasOwn(filters, filter) ||
    typeof query !== "string" ||
    query.length > 160 ||
    query.includes("\0") ||
    typeof bot !== "string" ||
    !(["", "main", "scout"].includes(bot) || uuid(bot)) ||
    typeof source !== "string" ||
    ![
      "",
      "Chat",
      "Group",
      "Routine",
      "Delegation",
      "Computer",
      "Tool",
      "Inbox",
      "Library",
    ].includes(source)
  )
    return bad;
  if (
    before != null &&
    (typeof before !== "object" ||
      !("id" in before) ||
      !uuid(before.id) ||
      !("stamp" in before) ||
      typeof before.stamp !== "string" ||
      !/^\d{16,18}$/.test(before.stamp))
  )
    return bad;
  // The chat loads every pin before displaying them. Keep search pages at 30.
  const pageSize =
    data.pinBatch === true && filter === "Pinned" && bot && !source && !query
      ? 200
      : 30;
  // Avoid reading full replies for the whole workspace when browsing without a query.
  const result = await pool.query(
    `WITH candidates AS (
 SELECT r.id,r.status,r.pinned,r.conversation,r.engine,r.model,r.changed,r.round_id,
 (extract(epoch from r.changed)*1000000)::bigint AS stamp,
 ${unread} AS unread,coalesce(r.speaker,b.name) AS name,b.avatar,b.color,q.room,g.name AS group_name,
 CASE WHEN q.id IS NOT NULL THEN 'Group' WHEN d.run IS NOT NULL OR r.status='schedule' THEN 'Routine'
 WHEN r.team_task IS NOT NULL OR EXISTS(SELECT 1 FROM handoffs h WHERE h.child=r.id OR h.result=r.id) THEN 'Delegation'
 WHEN r.tool_request->>'kind'='computer' THEN 'Computer' WHEN r.tool_request IS NOT NULL THEN 'Tool' WHEN r.restricted THEN 'Inbox' WHEN r.model IS NULL THEN 'Library' ELSE 'Chat' END AS source,
 CASE WHEN r.team_task IS NOT NULL THEN r.team_task WHEN q.summary THEN 'Summary · '||q.question WHEN q.id IS NOT NULL THEN q.question
 WHEN d.name IS NOT NULL THEN d.name||' · '||r.prompt
 WHEN EXISTS(SELECT 1 FROM handoffs h WHERE h.result=r.id) THEN 'Delegation summary'
 WHEN ${isHello} THEN 'Hello'
 ELSE r.prompt END AS prompt
 FROM runs r JOIN conversations c ON c.id=r.conversation JOIN bots b ON b.id=c.bot
 LEFT JOIN rounds q ON q.id=r.round_id LEFT JOIN rooms g ON g.id=q.room
 LEFT JOIN deliveries d ON d.run=r.id
 WHERE r.side_id IS NULL AND (r.pinned OR NOT ${isHello}) AND (c.lifecycle='active' OR q.id IS NOT NULL) AND ${filters[filter]} AND ($1='' OR r.conversation=$1)
 AND ($2::bigint IS NULL OR (r.changed,r.id)<(timestamptz 'epoch' + $2::bigint * interval '1 microsecond',$3::uuid))
 ), matches AS MATERIALIZED (
 -- The round foreign key lets Group use the partial round_answers index.
 SELECT c.* FROM candidates c WHERE CASE $4
 WHEN '' THEN true
 WHEN 'Group' THEN round_id IS NOT NULL
 ELSE source=$4 END
 AND ($5='' OR strpos(lower(concat_ws(' ',name,group_name,prompt)),lower($5))>0
 OR EXISTS(SELECT FROM uploads u WHERE u.turn=c.id AND u.conversation=c.conversation AND strpos(lower(u.name||' '||u.searchable),lower($5))>0)
 OR strpos(lower((SELECT string_agg(value,'' ORDER BY seq) FROM events WHERE run=c.id AND kind='text')),lower($5))>0)
 ORDER BY changed DESC,id DESC LIMIT ${pageSize + 1}
 )
 SELECT id,status,pinned,conversation,engine,model,changed,stamp,unread,name,avatar,color,room,group_name,source,
 substr(prompt,greatest(1,strpos(lower(prompt),lower($5))-32),240) AS prompt,
 substr(reply,greatest(1,strpos(lower(reply),lower($5))-32),240) AS reply
 FROM matches m LEFT JOIN LATERAL (
 SELECT string_agg(value,'' ORDER BY seq) AS reply FROM events WHERE run=m.id AND kind='text'
 ) e ON true ORDER BY changed DESC,id DESC`,
    [bot, before?.stamp ?? null, before?.id ?? null, source, query.trim()],
  );
  return {
    status: 200,
    body: {
      items: result.rows.slice(0, pageSize),
      more: result.rows.length > pageSize,
    },
  };
}
