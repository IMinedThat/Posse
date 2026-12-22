import { createHash, randomBytes } from "node:crypto";
import { pool } from "./database.ts";
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export async function publishTime(
  bot: string,
  id: string,
  revision: unknown,
  enable: boolean,
) {
  if (typeof revision !== "string") return { status: 400 };
  const token = randomBytes(32).toString("base64url");
  const result = await pool.query(
    `UPDATE routines SET calendar_digest=$4,revision=gen_random_uuid()
 WHERE conversation=$1 AND id=$2 AND revision::text=$3
 AND EXISTS(SELECT FROM conversations WHERE id=$1 AND lifecycle='active')
 RETURNING revision`,
    [bot, id, revision, enable ? digest(token) : null],
  );
  return result.rowCount
    ? {
        status: 200,
        body: {
          revision: result.rows[0].revision,
          token: enable ? token : undefined,
        },
      }
    : { status: 409 };
}
const stamp = (date: Date) =>
  date.toISOString().replaceAll(/[-:]/g, "").slice(0, 15) + "Z";
export async function calendar(token: string) {
  if (!/^[a-zA-Z0-9_-]{43}$/.test(token)) return;
  const { rows } = await pool.query(
    `WITH RECURSIVE occurrences AS (
 SELECT r.wall,r.zone,r.days,r.exceptions,r.minutes,r.until_day,r.enabled,r.daily,r.wall AS dt,1 AS n FROM routines r JOIN conversations c ON r.conversation=c.id
 WHERE r.calendar_digest=$1 AND c.lifecycle='active'
 UNION ALL
 SELECT o.wall,o.zone,o.days,o.exceptions,o.minutes,o.until_day,o.enabled,o.daily,following_wall(o.dt,o.zone,o.days,o.exceptions,o.minutes,o.until_day,routine_instant(o.dt,o.zone)),o.n+1 FROM occurrences o
 WHERE o.enabled AND o.daily AND o.dt IS NOT NULL AND o.dt<o.wall+interval '31 days' AND o.n<512)
 SELECT CASE WHEN enabled AND dt<=wall+interval '31 days' THEN routine_instant(dt,zone) END AS instant
 FROM occurrences ORDER BY n`,
    [digest(token)],
  );
  if (!rows.length) return;
  const now = stamp(new Date()),
    uid = digest(token).slice(0, 24);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Posse//Routine//EN",
    "CALSCALE:GREGORIAN",
  ];
  for (const row of rows)
    if (row.instant)
      lines.push(
        "BEGIN:VEVENT",
        // Never change this suffix. Calendars would add the event a second time.
        "UID:" + uid + "-" + stamp(row.instant) + "@anybot.local",
        "DTSTAMP:" + now,
        "DTSTART:" + stamp(row.instant),
        "SUMMARY:Posse routine",
        "TRANSP:TRANSPARENT",
        "END:VEVENT",
      );
  return [...lines, "END:VCALENDAR", ""].join("\r\n");
}
