import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import {
  constants,
  copyFileSync,
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { discard, keep, look } from "./keychain.ts";
import { VaultError } from "./personal-vault-rules.ts";
import { replaceFile } from "./safe-file.ts";

// How the vault is kept on the disk. All of the cryptography is OpenSSL's, by way
// of Node: scrypt, HKDF-SHA256 and AES-256-GCM.
//
// The file has one line of plain text, which says how to open it, and then the
// encrypted rest. A key made for this file (`dek`) encrypts the rest. That key is
// in the first line, encrypted with one made from two things together: a key in
// the Mac keychain and the passphrase. Neither of them opens anything alone. The
// first line is covered by the encryption, so nobody can change it unnoticed.
//
// The keychain also has a number that goes up with each save. A file with another
// number isn't the last one that was saved.
const drawer = "Posse accounts";
const nameOf = (id: string) => "personal-vault-" + id;
const countOf = (id: string) => nameOf(id) + "-count";
const inKeychain = (count: number) =>
  "count." + String(count).padStart(16, "0");

export const derive = (text: string, salt: Buffer, N = 131072) =>
  new Promise<Buffer>((ok, fail) =>
    scrypt(
      text.normalize("NFKC"),
      salt,
      32,
      { N, r: 8, p: 1, maxmem: 256 * N * 8 },
      (e, key) => (e ? fail(e) : ok(key)),
    ),
  );
export function encrypt(key: Buffer, value: Buffer | string, about: string) {
  const iv = randomBytes(12);
  const seal = createCipheriv("aes-256-gcm", key, iv).setAAD(
    Buffer.from(about),
  );
  const body = Buffer.concat([seal.update(value), seal.final()]);
  return Buffer.concat([iv, seal.getAuthTag(), body]);
}
// Throws unless both the key and `about` are right and nothing was changed.
export function decrypt(key: Buffer, box: Buffer, about: string) {
  if (box.length < 28) throw Error("Too short");
  const open = createDecipheriv("aes-256-gcm", key, box.subarray(0, 12), {
    authTagLength: 16,
  });
  open.setAAD(Buffer.from(about)).setAuthTag(box.subarray(12, 28));
  return Buffer.concat([open.update(box.subarray(28)), open.final()]);
}

type Header = {
  "posse-vault": 2;
  // Which key in the keychain it belongs to. Each passphrase has its own.
  id: string;
  salt: string;
  key: string;
  count: number;
  // The one it replaced, until that one's key is gone.
  was?: string;
};
const uuid = /^[0-9a-f-]{36}$/;
const purpose = (id: string) => "posse-vault 2 " + id;
const starts = '{"posse-vault":';
export const damaged = () =>
  new VaultError(
    "Couldn’t open the vault. Its file is damaged. Nothing was changed.",
    503,
  );
// The first line and the rest. Undefined for a vault from before.
function parsed(bytes: Buffer) {
  if (bytes.subarray(0, starts.length).toString() !== starts) return;
  const end = bytes.indexOf("\n");
  if (end < 0 || end > 1000) throw damaged();
  const line = bytes.subarray(0, end).toString();
  let head: Header;
  try {
    head = JSON.parse(line);
  } catch {
    throw damaged();
  }
  if ((head["posse-vault"] as number) > 2)
    throw new VaultError(
      "A newer version of Posse made this vault. Update Posse to open it.",
      503,
    );
  if (
    head["posse-vault"] !== 2 ||
    !uuid.test(head.id) ||
    !/^[0-9a-f]{64}$/.test(head.salt) ||
    !/^[0-9a-f]{120}$/.test(head.key) ||
    !Number.isSafeInteger(head.count) ||
    head.count < 1 ||
    (head.was !== undefined && !uuid.test(head.was))
  )
    throw damaged();
  return { head, line, body: bytes.subarray(end + 1) };
}
type Parsed = NonNullable<ReturnType<typeof parsed>>;

async function fromKeychain(name: string) {
  let key: string | null;
  try {
    key = await look(drawer, name);
  } catch {
    throw new VaultError(
      "Couldn’t open the vault. Unlock your Mac’s keychain and try again.",
      503,
    );
  }
  if (!key)
    throw new VaultError(
      "The key to this vault isn’t in your keychain, so it can’t be opened.",
      503,
    );
  if (!/^[0-9a-f]{64}$/.test(key)) throw damaged();
  return Buffer.from(key, "hex");
}
// Both halves together. `id` is part of it, so a key never fits another vault.
async function outer(id: string, salt: Buffer, device: Buffer, pass: string) {
  const typed = await derive(pass, salt);
  const both = Buffer.concat([device, typed]);
  const key = Buffer.from(hkdfSync("sha256", both, salt, purpose(id), 32));
  for (const used of [typed, both]) used.fill(0);
  return key;
}
const wrong = () => new VaultError("That isn’t the passphrase.", 403);
// The key of the file, from nothing but the passphrase, the keychain and the disk.
async function innerKey({ id, salt, key }: Header, passphrase: string) {
  const device = await fromKeychain(nameOf(id));
  const devicePrint = print(device);
  const from = await outer(id, Buffer.from(salt, "hex"), device, passphrase);
  device.fill(0);
  try {
    return {
      dek: decrypt(from, Buffer.from(key, "hex"), purpose(id)),
      devicePrint,
    };
  } catch {
    throw wrong();
  } finally {
    from.fill(0);
  }
}
function content<T>(dek: Buffer, { line, body }: Parsed): T {
  try {
    return JSON.parse(decrypt(dek, body, line).toString());
  } catch {
    throw damaged();
  }
}
const print = (bytes: Buffer) => createHash("sha256").update(bytes).digest();

// A vault from before 26 December 2026: only the keychain key encrypted it, and
// the passphrase was compared with a hash inside. Reading it changes nothing.
type Former = { version: 1; door: { salt: string; hash: string } };
async function former<T>(bytes: Buffer, passphrase: string) {
  const key = await fromKeychain("personal-vault");
  let kept: (Former & T) | undefined;
  try {
    // It had no text of its own that was covered too.
    kept = JSON.parse(decrypt(key, bytes, "").toString());
  } catch {}
  key.fill(0);
  if (kept?.version !== 1 || !kept.door) throw damaged();
  const hash = await derive(
    passphrase,
    Buffer.from(kept.door.salt, "hex"),
    65536,
  );
  const right = Buffer.from(kept.door.hash, "hex");
  if (right.length !== hash.length || !timingSafeEqual(hash, right))
    throw wrong();
  return kept as T;
}

export type Opened<T> = {
  value: T;
  // From before. It has to be saved with create() to be protected by both.
  former?: Buffer;
  // Not the last one that was saved, or nobody can tell.
  older?: boolean;
};
export function vaultFile<T>(file: string) {
  // The same again, for when the first one is damaged. Never an older version,
  // so what was deleted isn't in it and an earlier passphrase doesn't open it.
  const second = file + ".copy";
  let degraded = false;
  const fingerprint = () =>
    existsSync(file) ? print(readFileSync(file)) : undefined;
  function unchanged(expected?: Buffer) {
    const seen = fingerprint();
    if (expected ? !seen?.equals(expected) : seen !== undefined)
      throw new VaultError(
        "The vault’s file was changed outside Posse. Lock the vault and unlock it again.",
        409,
      );
  }
  async function mirror(bytes: Buffer) {
    try {
      if (!existsSync(second) || !bytes.equals(readFileSync(second)))
        await replaceFile(second, bytes);
      degraded = false;
    } catch {
      degraded = true;
    }
  }
  type Held = Header & {
    dek: Buffer;
    print?: Buffer;
    devicePrint: Buffer;
    recovering?: boolean;
  };
  let held: Held | undefined;
  function close() {
    held?.dek.fill(0);
    held = undefined;
  }
  const readIn = (from: string) => {
    try {
      return readFileSync(from);
    } catch {
      throw damaged();
    }
  };
  const forget = async (id: string) => {
    for (const name of [nameOf(id), countOf(id)])
      if (await look(drawer, name)) await discard(drawer, name);
  };
  // Writes everything down and proves it before the old file goes. With a
  // passphrase, that is done the way the next start of Posse will do it.
  async function write(h: Held, value: T, passphrase?: string) {
    const before = h.print;
    // Someone put another file there, such as one from a backup. Saving would
    // destroy it.
    unchanged(before);
    const count = h.count + 1;
    // The number goes first. If this stops halfway, the file counts as an older
    // one and bots lose their access. The other way round they could keep it.
    await keep(drawer, countOf(h.id), inKeychain(count));
    try {
      // It may have been locked meanwhile, and then its key is gone.
      if (held !== h) throw new VaultError("The vault was locked.", 423);
      const line = JSON.stringify({
        "posse-vault": 2,
        id: h.id,
        salt: h.salt,
        key: h.key,
        count,
        ...(h.was && { was: h.was }),
      } satisfies Header);
      const text = JSON.stringify(value);
      const bytes = Buffer.concat([
        Buffer.from(line + "\n"),
        encrypt(h.dek, text, line),
      ]);
      const dek = Buffer.from(h.dek);
      try {
        await replaceFile(
          file,
          bytes,
          async (written) => {
            // Ordinary edits also need the same device key at restart.
            if (!passphrase) {
              const device = await fromKeychain(nameOf(h.id)).catch(
                () => undefined,
              );
              const matches = device && print(device).equals(h.devicePrint);
              device?.fill(0);
              if (!matches)
                throw new VaultError(
                  "The vault key is unavailable or changed. Unlock the vault again.",
                  409,
                );
            }
            const again = parsed(written)!;
            const key = passphrase
              ? (await innerKey(again.head, passphrase)).dek
              : dek;
            const same = JSON.stringify(content(key, again)) === text;
            if (key !== dek) key.fill(0);
            if (!same) throw damaged();
          },
          () => {
            if (held !== h) throw new VaultError("The vault was locked.", 423);
            unchanged(before);
            if (h.recovering && before) {
              copyFileSync(
                file,
                file + ".damaged-" + randomUUID(),
                constants.COPYFILE_EXCL,
              );
              unchanged(before);
            }
          },
        );
      } finally {
        dek.fill(0);
      }
      h.count = count;
      h.print = print(bytes);
      delete h.recovering;
      await mirror(bytes);
    } catch (e) {
      // The old file is still the last one.
      if (h.count !== count && h.count)
        await keep(drawer, countOf(h.id), inKeychain(h.count)).catch(() => {});
      throw e;
    }
  }
  // Encrypts it with everything new. What was there before, a vault from an
  // earlier version or one with an earlier passphrase, stays until this is proven.
  async function create(value: T, passphrase: string, original?: Buffer) {
    const last = held;
    const id = randomUUID();
    const device = randomBytes(32);
    const salt = randomBytes(32);
    const dek = randomBytes(32);
    const seen = last?.print ?? original;
    unchanged(seen);
    let next: Held | undefined;
    try {
      await keep(drawer, nameOf(id), device.toString("hex"));
      const from = await outer(id, salt, device, passphrase);
      next = {
        "posse-vault": 2,
        id,
        salt: salt.toString("hex"),
        key: encrypt(from, dek, purpose(id)).toString("hex"),
        count: 0,
        ...(last && { was: last.id }),
        dek,
        print: seen,
        devicePrint: print(device),
      };
      from.fill(0);
      if (held !== last) throw new VaultError("The vault was locked.", 423);
      held = next;
      await write(next, value, passphrase);
    } catch (e) {
      // Only if the new file didn't take over, or its key would be lost.
      if (!next?.count) {
        if (next && held === next) held = last;
        else if (held !== last) last?.dek.fill(0);
        dek.fill(0);
        await forget(id).catch(() => {});
      }
      throw e;
    } finally {
      device.fill(0);
    }
    last?.dek.fill(0);
    await finish(next);
  }
  // With its key gone, older copies of a vault can't be opened anymore. If the
  // keychain refuses, the next start tries again.
  async function finish(h: Held) {
    if (!h.was) return;
    try {
      await forget(h.was);
      delete h.was;
    } catch {}
  }
  return {
    close,
    exists: () => existsSync(file) || existsSync(second),
    present: () => existsSync(file),
    degraded: () => degraded || !existsSync(second),
    async verifiedCopy(passphrase: string) {
      try {
        const other = parsed(readIn(second));
        if (!other) return false;
        const { dek: key } = await innerKey(other.head, passphrase);
        try {
          content(key, other);
          return true;
        } finally {
          key.fill(0);
        }
      } catch {
        return false;
      }
    },
    create,
    save(value: T) {
      if (!held) throw new VaultError("The vault is locked.", 423);
      return write(held, value);
    },
    async open(passphrase: string, copy = false): Promise<Opened<T>> {
      close();
      if (!copy && !existsSync(file)) throw damaged();
      const prior = copy ? fingerprint() : undefined;
      const bytes = readIn(copy ? second : file);
      const at = parsed(bytes);
      if (!at)
        return {
          value: await former<T>(bytes, passphrase).catch((e) => {
            // With its first line gone, a file of today looks like one from
            // before. The second copy says which it was.
            if (e.status !== 403 && !copy && existsSync(second))
              throw damaged();
            throw e;
          }),
          former: print(bytes),
          older: true,
        };
      const { dek, devicePrint } = await innerKey(at.head, passphrase);
      let value: T;
      try {
        value = content<T>(dek, at);
      } catch (e) {
        dek.fill(0);
        throw e;
      }
      const known = await look(drawer, countOf(at.head.id)).catch(() => null);
      const last = /^count\.(\d{16})$/.exec(known ?? "")?.[1];
      const older = Number(last ?? -1) !== at.head.count;
      if (!copy) {
        unchanged(print(bytes));
        if (!older) await mirror(bytes);
      }
      const h: Held = {
        ...at.head,
        // Never lower than any that was used, or an old file could fit again.
        count: Math.max(at.head.count, Number(last ?? 0)),
        dek,
        devicePrint,
        recovering: copy,
        print: copy ? prior : print(bytes),
      };
      held = h;
      await finish(h);
      return { value, older };
    },
    // Whether this is the passphrase of the vault that is open now.
    async fits(passphrase: string) {
      const h = held;
      if (!h) throw new VaultError("The vault is locked.", 423);
      const { dek } = await innerKey(h, passphrase);
      const same = held === h && timingSafeEqual(dek, h.dek);
      dek.fill(0);
      if (!same) throw wrong();
    },
    // Out of the way, never deleted. Someone with the right key and passphrase
    // can put it back by its old name.
    aside() {
      close();
      const kept = `${file}.kept-${Date.now()}`;
      if (existsSync(file)) renameSync(file, kept);
      if (existsSync(second)) renameSync(second, kept + ".copy");
    },
  };
}
