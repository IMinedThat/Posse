import { pool } from "./database.ts";
import { safeTask } from "./procedure-check.ts";
import { includedAuth } from "./providers.ts";

// Only personal messages are eligible. No model call, embeddings or second transcript.
export async function patterns(bot: string, preferences: boolean) {
  const { rows } = await pool.query(
    `
 WITH recent AS (
 SELECT r.id,r.prompt,r.created FROM runs r
 WHERE conversation=$1 AND NOT restricted AND NOT suggestion_hidden AND auth IN ${includedAuth}
 AND side_id IS NULL AND round_id IS NULL AND team_task IS NULL AND tool_request IS NULL AND status='done'
 AND created>now()-interval '90 days' AND length(prompt) BETWEEN 10 AND 500
 AND prompt !~ '[[:cntrl:]]' AND left(prompt,1)<>'/'
 AND NOT EXISTS(SELECT FROM deliveries d WHERE d.run=r.id)
 ORDER BY created DESC LIMIT 200
 ), grouped AS (
 SELECT (array_agg(id ORDER BY created DESC))[1] AS id,
 (array_agg(prompt ORDER BY created DESC))[1] AS note,
 (array_agg(created ORDER BY created DESC))[1:3] AS times, count(*)::int AS uses,max(created) AS latest,min(created) AS earliest
 FROM recent GROUP BY lower(trim(prompt)))
 SELECT id,note,uses,times FROM grouped g
 WHERE (note ~* '^(I prefer |I always |Remember (that )?|My preferred |Please always |I like my |I usually |Please keep |I work in |My time zone is )')=$2
 AND NOT EXISTS(SELECT FROM knowledge k WHERE owner=$1 AND lower(k.note)=lower(g.note))
 AND ($2 OR (latest-earliest>=interval '1 day' AND latest>now()-interval '7 days'
 AND note ~* '^(please )?(prepare|summari[sz]e|draft|compare|check|review|organize|make|write|create|list|compile) '
 AND NOT EXISTS(SELECT FROM routines WHERE conversation=$1 AND lower(prompt)=lower(g.note))
 AND NOT EXISTS(SELECT FROM skill_versions s WHERE s.conversation=$1 AND lower(s.steps)=lower(g.note))))
 ORDER BY uses DESC,latest DESC LIMIT 10`,
    [bot, preferences],
  );
  return rows.filter((r) => safeTask(r.note)).slice(0, preferences ? 3 : 1);
}
export async function dismissPattern(bot: string, id: string) {
  const changed = await pool.query(
    `UPDATE runs SET suggestion_hidden=true WHERE conversation=$1 AND NOT suggestion_hidden AND lower(trim(prompt))=(
 SELECT lower(trim(prompt)) FROM runs WHERE conversation=$1 AND id::text=$2 AND NOT restricted AND auth IN ${includedAuth} AND status='done')`,
    [bot, id],
  );
  return { status: changed.rowCount ? 200 : 409 };
}
