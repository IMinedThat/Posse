import { pool } from "./database.ts";
import { digest } from "./routines.ts";
import { alertPhone, validPush, deliverAlerts } from "./push.ts";
export const pushEnabled =
  process.env.PAI_EXPO_PUSH === "1" && process.env.TEST_WORKSPACE !== "1";
export async function registration(token: string, bot: string, value: unknown) {
  if (value !== null && (!pushEnabled || !validPush(value))) return 400;
  try {
    const r = await pool.query(
      `UPDATE devices SET push_token=$3,push_cursor=(SELECT coalesce(max(e.seq),0)::text FROM events e)
 WHERE conversation=$1 AND digest=$2 AND paired AND expires>now()`,
      [bot, digest(token), value],
    );
    return r.rowCount ? 200 : 401;
  } catch {
    return 409;
  }
}
export async function pendingFile(token: string, bot: string) {
  return (
    await pool.query(
      `SELECT r.id,f.ticket,f.body,r.created+interval '5 minutes' AS expires
 FROM devices d JOIN conversations c ON d.conversation=c.id JOIN runs r ON r.conversation=c.id
 JOIN file_requests f ON r.id=f.run JOIN runs src ON src.id=f.source
 WHERE d.digest=$1 AND d.conversation=$2 AND d.paired AND d.file_approval AND d.expires>now()
 AND c.lifecycle='active' AND c.files_enabled AND c.file_revision=f.revision AND r.status='review'
 AND r.created>now()-interval '5 minutes' AND src.conversation=c.id AND NOT src.restricted AND left(src.prompt,1)<>'/'`,
      [digest(token), bot],
    )
  ).rows[0];
}
export const notifyDevices = () => deliverAlerts(pool, alertPhone);
