import { randomBytes } from "node:crypto";
import { decrypt, derive, encrypt } from "./personal-vault-file.ts";
import {
  checkLabels,
  isKind,
  tidy,
  titled,
  VaultError,
} from "./personal-vault-rules.ts";
import type { Found, Read } from "./personal-vault-import.ts";

// A backup has to open when this Mac and its keychain are gone. It is encrypted
// with a code of 160 random bits instead, which Posse shows once and never keeps.
// It has the entries and never which bot may use them.
const starts = '{"posse-vault-backup":';
const about = "posse-vault-backup 1";
export const backupLimit = 2_000_000;
// Crockford's letters, without the ones that look like others.
const letters = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const newCode = () =>
  [...randomBytes(32)]
    .map((byte) => letters[byte % 32])
    .join("")
    .replace(/.{4}(?=.)/g, "$&-");
const typed = (code: unknown) => {
  const text = (typeof code === "string" ? code : "")
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  if (!/^[0-9A-HJKMNP-TV-Z]{32}$/.test(text))
    throw new VaultError("Enter the whole code of this backup.", 403);
  return text;
};
const bad = () => new VaultError("This backup is damaged.");

export async function make(entries: Found[], at: number) {
  const code = newCode();
  const salt = randomBytes(32);
  const key = await derive(typed(code), salt);
  const text = JSON.stringify(
    entries.map(({ kind, title, values }) => ({ kind, title, values })),
  );
  const box = encrypt(key, text, about);
  // Nobody can check it later, once it is needed.
  if (decrypt(key, box, about).toString() !== text) throw bad();
  key.fill(0);
  const file =
    JSON.stringify({
      "posse-vault-backup": 1,
      made: new Date(at).toISOString(),
      salt: salt.toString("hex"),
      box: box.toString("base64"),
    }) + "\n";
  if (file.length > backupLimit)
    throw new VaultError(
      "This vault is too large for a backup of this kind. Nothing was saved.",
      413,
    );
  return { code, file };
}
export const isBackup = (text: unknown): text is string =>
  typeof text === "string" && text.startsWith(starts);
export async function restore(text: string, code: unknown): Promise<Read> {
  if (text.length > backupLimit) throw bad();
  let salt: Buffer, box: Buffer;
  try {
    const head = JSON.parse(text);
    if (
      head["posse-vault-backup"] !== 1 ||
      !/^[0-9a-f]{64}$/.test(head.salt) ||
      typeof head.box !== "string"
    )
      throw bad();
    salt = Buffer.from(head.salt, "hex");
    box = Buffer.from(head.box, "base64");
  } catch {
    throw bad();
  }
  const key = await derive(typed(code), salt);
  let entries: Partial<Found>[];
  try {
    entries = JSON.parse(decrypt(key, box, about).toString());
  } catch {
    throw new VaultError(
      "This code doesn’t open this backup, or the file is damaged.",
      403,
    );
  } finally {
    key.fill(0);
  }
  const all: Read = { found: [], skipped: [] };
  entries.forEach(({ kind, title, values }, i) => {
    try {
      if (!isKind(kind)) throw bad();
      const found = {
        kind,
        title: titled(kind, title),
        values: tidy(kind, values),
      };
      checkLabels(kind, found.title, found.values);
      all.found.push(found);
    } catch (e) {
      if (!(e instanceof VaultError)) throw e;
      all.skipped.push({ line: i + 1, why: e.message });
    }
  });
  return all;
}
