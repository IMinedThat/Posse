import type { Pool } from "pg";

// The window supplies local calendar boundaries, including repeated or skipped
// hours. Keep prompts, message content and individual run IDs out of the result.
export async function usageHistory(
  pool: Pick<Pool, "query">,
  bot: string,
  input: Record<string, unknown>,
) {
  const { edges, all } = input;
  if (
    typeof all !== "boolean" ||
    !Array.isArray(edges) ||
    edges.length < 2 ||
    edges.length > 33 ||
    edges.some(
      (x, i) =>
        !Number.isSafeInteger(x) ||
        Math.abs(x) > 8e12 ||
        (i && x <= edges[i - 1]),
    ) ||
    edges.at(-1) - edges[0] > 32 * 86400000
  )
    return { status: 400 };
  const dates = edges.map((x) => new Date(x).toISOString());
  // A single collected reply may be the result of multiple handoffs.
  const { rows } = await pool.query(
    `
 SELECT width_bucket(r.created,$1::timestamptz[])-1 AS bucket,
 r.conversation AS bot,b.name,d.routine,d.name AS title,r.auth,r.model,
 CASE WHEN d.run IS NOT NULL THEN 'Routines'
 WHEN r.team_task IS NOT NULL OR h.run IS NOT NULL THEN 'Delegated'
 WHEN NOT r.restricted OR r.side_id IS NOT NULL OR r.round_id IS NOT NULL THEN 'Person'
 ELSE 'Other / unknown' END AS source,
 count(*)::int AS runs,
 count(*) FILTER(WHERE r.input_tokens IS NOT NULL AND r.output_tokens IS NOT NULL)::int AS measured,
 sum(r.input_tokens) AS input,sum(r.output_tokens) AS output,sum(r.cached_tokens) AS cached,
 count(r.estimated_usd)::int AS priced,sum(r.estimated_usd) AS cost
 FROM runs r JOIN conversations c ON c.id=r.conversation JOIN bots b ON b.id=c.bot
 LEFT JOIN (SELECT child AS run FROM handoffs UNION SELECT result FROM handoffs) h ON h.run=r.id
 LEFT JOIN deliveries d ON d.run=r.id
 WHERE r.created >= $2 AND r.created < $3 AND r.model IS NOT NULL
 AND c.lifecycle <> 'deleted' AND ($4::text IS NULL OR r.conversation=$4)
 GROUP BY 1,2,3,4,5,6,7,8 ORDER BY 1,2,3,4,5,6,7,8
 `,
    [dates, dates[0], dates.at(-1), all ? null : bot],
  );
  return { status: 200, body: { rows } };
}
