import { createHash, randomBytes } from "node:crypto";
import type { Pool, PoolClient } from "pg";

type Db = Pick<Pool | PoolClient, "query">;
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const secret = () => randomBytes(24).toString("base64url");
const token32 = /^[\w-]{32}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

// Only this short label is kept, never what the device sent.
export function deviceKind(agent = "") {
  if (/iphone/i.test(agent)) return "iPhone";
  if (/ipad/i.test(agent)) return "iPad";
  if (/android|okhttp/i.test(agent)) return "Android device";
  if (/cfnetwork/i.test(agent)) return "iPhone or iPad";
  if (/macintosh/i.test(agent)) return "Mac browser";
  if (/windows/i.test(agent)) return "Windows browser";
  if (/linux|cros/i.test(agent)) return "Linux browser";
  return "";
}
export function deviceName(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const name = value.trim().replace(/\s+/g, " ");
  if (name.length <= 60 && !/[\p{Cc}\p{Cf}]/u.test(name)) return name;
}

export async function redeemDevice(db: Db, code: string, agent?: string) {
  if (!token32.test(code)) return;
  const token = secret();
  const { rows } = await db.query(
    `UPDATE devices SET paired=true,digest=$2,kind=$3,paired_at=now(),last_seen=now(),expires=now()+interval '30 days'
     WHERE conversation IN (SELECT id FROM conversations WHERE lifecycle='active')
     AND digest=$1 AND NOT paired AND expires>now() RETURNING conversation`,
    [digest(code), digest(token), deviceKind(agent)],
  );
  if (rows.length)
    return { token, conversation: rows[0].conversation as string };
}

export type DeviceAccess = { send: boolean; files: boolean };
// Inside a transaction the row stays locked, so a change to it either comes
// before the message or waits until the message is in.
export async function deviceAccess(
  db: Db,
  token: string,
  conversation: string,
  lock = false,
): Promise<DeviceAccess | undefined> {
  if (!token32.test(token)) return;
  const { rows } = await db.query(
    `SELECT id,can_send AS send,file_approval AS files,
       last_seen IS NULL OR last_seen<now()-interval '1 minute' AS stale
     FROM devices WHERE digest=$1 AND conversation=$2 AND paired AND expires>now()` +
      (lock ? " FOR SHARE" : ""),
    [digest(token), conversation],
  );
  if (!rows.length) return;
  const { id, send, files, stale } = rows[0];
  // Seeing a device is a courtesy. It never stops the device from working.
  if (stale && !lock)
    await db
      .query("UPDATE devices SET last_seen=now() WHERE id=$1", [id])
      .catch(() => {});
  return { send, files };
}

export async function manageDevices(
  db: Db,
  conversation: string,
  input: Record<string, unknown>,
) {
  const { op, id } = input ?? {};
  const bad = { status: 400, body: { error: "Check the device details." } };
  const changed = (rows: number | null) =>
    rows
      ? { status: 200, body: {} }
      : { status: 409, body: { error: "This device is no longer connected." } };
  if (op === "list") {
    const { rows } = await db.query(
      `SELECT id,name,kind,paired,expires,can_send AS send,file_approval AS files,
         push_token IS NOT NULL AS notifications,paired_at AS "pairedAt",last_seen AS "lastSeen",
         coalesce(paired AND last_seen>now()-interval '90 seconds',false) AS active
       FROM devices WHERE conversation=$1 AND expires>now()
       ORDER BY paired DESC,last_seen DESC NULLS LAST,id`,
      [conversation],
    );
    return { status: 200, body: { devices: rows } };
  }
  if (op === "invite") {
    const name = deviceName(input.name ?? "");
    if (
      name === undefined ||
      typeof input.send !== "boolean" ||
      typeof input.files !== "boolean"
    )
      return bad;
    const code = secret();
    await db.query("SELECT id FROM conversations WHERE id=$1 FOR UPDATE", [
      conversation,
    ]);
    // A new code replaces the one before it.
    await db.query(
      "DELETE FROM devices WHERE conversation=$1 AND (expires<=now() OR NOT paired)",
      [conversation],
    );
    const { rows } = await db.query(
      "INSERT INTO devices(conversation,digest,name,can_send,file_approval) VALUES($1,$2,$3,$4,$5) RETURNING id,expires",
      [conversation, digest(code), name, input.send, input.files],
    );
    return { status: 200, body: { code, ...rows[0] } };
  }
  if (typeof id !== "string" || !uuid.test(id)) return bad;
  if (op === "revoke" || op === "cancel")
    return changed(
      (
        await db.query(
          "DELETE FROM devices WHERE conversation=$1 AND id=$2 AND paired=$3",
          [conversation, id, op === "revoke"],
        )
      ).rowCount,
    );
  if (op === "rename") {
    const name = deviceName(input.name);
    if (!name) return bad;
    return changed(
      (
        await db.query(
          "UPDATE devices SET name=$3 WHERE conversation=$1 AND id=$2 AND paired AND expires>now()",
          [conversation, id, name],
        )
      ).rowCount,
    );
  }
  if (op === "allow") {
    const column =
      input.what === "send"
        ? "can_send"
        : input.what === "files"
          ? "file_approval"
          : undefined;
    if (!column || typeof input.on !== "boolean") return bad;
    return changed(
      (
        await db.query(
          `UPDATE devices SET ${column}=$3 WHERE conversation=$1 AND id=$2 AND paired AND expires>now()`,
          [conversation, id, input.on],
        )
      ).rowCount,
    );
  }
  return bad;
}
