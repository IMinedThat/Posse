import { randomBytes, createHash } from "node:crypto";
import { readFileSync, writeFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
const hash = (code: string) => createHash("sha256").update(code).digest("hex");
export function issueOwnerCode(root: string, now = Date.now()) {
  const code = "owner-" + randomBytes(24).toString("base64url");
  const target = join(root, "owner-login");
  const temp = target + "-" + randomBytes(8).toString("hex");
  writeFileSync(
    temp,
    JSON.stringify({ digest: hash(code), expires: now + 300000 }),
    { mode: 0o600, flag: "wx" },
  );
  renameSync(temp, target);
  return code;
}
// A single controller owns the workspace. Consume the exact entry by rename before returning access.
export function consumeOwnerCode(root: string, code: string, now = Date.now()) {
  if (!/^owner-[\w-]{32}$/.test(code)) return false;
  const target = join(root, "owner-login");
  const claim = target + "-" + randomBytes(8).toString("hex");
  try {
    const raw = readFileSync(target, "utf8");
    const row = JSON.parse(raw);
    if (
      row.digest !== hash(code) ||
      !Number.isSafeInteger(row.expires) ||
      row.expires <= now
    )
      return false;
    renameSync(target, claim);
    return readFileSync(claim, "utf8") === raw;
  } catch {
    return false;
  } finally {
    rmSync(claim, { force: true });
  }
}

// Browser sessions never receive the permanent launcher credential.
export function browserSession(root: string, now = Date.now()) {
  const token = randomBytes(32).toString("hex");
  const file = join(root, "web-" + hash(token));
  writeFileSync(file, String(now + 86400000), { mode: 0o600, flag: "wx" });
  return token;
}
export function browserAuthorized(
  root: string,
  token: string,
  now = Date.now(),
) {
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  const file = join(root, "web-" + hash(token));
  try {
    const expiry = Number(readFileSync(file, "utf8"));
    if (Number.isSafeInteger(expiry) && expiry > now) return true;
    rmSync(file, { force: true });
  } catch {}
  return false;
}
export function browserLogout(root: string, token: string) {
  rmSync(join(root, "web-" + hash(token)), { force: true });
}
