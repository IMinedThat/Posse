import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scrypt,
} from "node:crypto";
import {
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { googleKey } from "./providers.ts";
import { chatgptStatus } from "./chatgpt.ts";
import { claudeStatus } from "./claude.ts";
import { forgetCodex } from "./codex-login.ts";
import { usable } from "./keychain.ts";
import { sealed } from "./sealed.ts";
import { root } from "./workspace.ts";
const unlocked = new Map<string, string>();
const file = (bot: string) => root + "/vault-" + bot;
export const scope = (bot: string, provider: string) =>
  provider === "gemini"
    ? bot + "-gemini"
    : provider === "anthropic"
      ? bot + "-anthropic"
      : bot;
// A key saved under Accounts works for every bot. One that was saved for a
// single bot before that still comes first there.
export const everyone = "shared";
export const apiKey = (bot: string, provider = "api-key") =>
  unlocked.get(scope(bot, provider)) ?? unlocked.get(scope(everyone, provider));
// The Mac's keychain protects the keys, so nobody has to type a passphrase
// after every restart. A computer without one still asks for it.
const box = sealed<Record<string, string>>(root + "/keys.enc", "keys");
let kept: Record<string, string> = {},
  opening: Promise<void> | undefined;
export function openKeys() {
  // A keychain that can't be opened right now is asked again next time.
  opening ??= box.load().then(
    (found) => {
      kept = found ?? {};
      for (const [name, key] of Object.entries(kept)) unlocked.set(name, key);
    },
    (e) => {
      opening = undefined;
      throw e;
    },
  );
  return opening;
}
let writing = Promise.resolve();
function put(change: (keys: Record<string, string>) => void) {
  const next = writing.then(async () => {
    await openKeys();
    const keys = { ...kept };
    change(keys);
    if (JSON.stringify(keys) === JSON.stringify(kept)) return;
    await box.save(keys);
    kept = keys;
  });
  writing = next.catch(() => {});
  return next;
}
const derive = (text: string, salt: Buffer) =>
  new Promise<Buffer>((ok, fail) =>
    scrypt(
      text,
      salt,
      32,
      { N: 65536, maxmem: 128 * 1024 * 1024 },
      (e, result) => (e ? fail(e) : ok(result)),
    ),
  );
const editing = new Set<string>();
export async function vault(
  bot: string,
  op: string,
  passphrase?: unknown,
  value?: unknown,
) {
  if (editing.has(bot)) return 409;
  editing.add(bot);
  try {
    return await editVault(bot, op, passphrase, value);
  } finally {
    editing.delete(bot);
  }
}
async function editVault(
  bot: string,
  op: string,
  passphrase?: unknown,
  value?: unknown,
) {
  const valid =
    typeof value === "string" &&
    (bot.endsWith("-gemini")
      ? googleKey(value)
      : /^sk-[\w-]{16,512}$/.test(value));
  try {
    if (op === "lock" || op === "forget") {
      if (op === "forget") {
        await put((keys) => delete keys[bot]);
        rmSync(file(bot), { force: true });
      }
      unlocked.delete(bot);
      return 200;
    }
    if (op === "store" && usable()) {
      await openKeys();
      if (existsSync(file(bot)) || kept[bot]) return 409;
      if (!valid) return 400;
      await put((keys) => (keys[bot] = value));
      unlocked.set(bot, value);
      return 200;
    }
  } catch {
    return 503;
  }
  if (
    typeof passphrase !== "string" ||
    passphrase.length < 12 ||
    passphrase.length > 256
  )
    return 400;
  if (op === "store") {
    if (existsSync(file(bot))) return 409;
    if (!valid) return 400;
    const salt = randomBytes(16),
      nonce = randomBytes(12);
    const cipher = createCipheriv(
      "aes-256-gcm",
      await derive(passphrase, salt),
      nonce,
    );
    cipher.setAAD(Buffer.from(bot));
    const bytes = Buffer.concat([cipher.update(value), cipher.final()]);
    writeFileSync(
      file(bot) + ".new",
      Buffer.concat([salt, nonce, cipher.getAuthTag(), bytes]),
      { mode: 0o600 },
    );
    renameSync(file(bot) + ".new", file(bot));
    unlocked.set(bot, value);
    return 200;
  }
  if (op !== "unlock") return 400;
  try {
    const b = readFileSync(file(bot));
    const decipher = createDecipheriv(
      "aes-256-gcm",
      await derive(passphrase, b.subarray(0, 16)),
      b.subarray(16, 28),
    );
    decipher.setAAD(Buffer.from(bot));
    decipher.setAuthTag(b.subarray(28, 44));
    const key = Buffer.concat([
      decipher.update(b.subarray(44)),
      decipher.final(),
    ]).toString();
    unlocked.set(bot, key);
    // That was the last time. The Mac remembers it from here on.
    if (usable())
      await put((keys) => (keys[bot] = key)).then(
        () => rmSync(file(bot), { force: true }),
        () => {},
      );
    return 200;
  } catch {
    return 403;
  }
}
export async function clearBotAccount(id: string) {
  const names = ["api-key", "anthropic", "gemini"].map((p) => scope(id, p));
  for (const name of names) {
    unlocked.delete(name);
    rmSync(file(name), { force: true });
  }
  if (usable())
    await put((keys) => {
      for (const name of names) delete keys[name];
    });
  forgetCodex(id);
}
export async function credentials(bot: string) {
  const [chatgpt, claude] = await Promise.all([
    chatgptStatus(),
    claudeStatus(),
    openKeys().catch(() => {}),
  ]);
  const stored = (name: string) => existsSync(file(name)) || !!kept[name];
  return {
    ...claude,
    ...chatgpt,
    // Whether this computer keeps keys itself, without a passphrase.
    remembers: usable(),
    keys: Object.fromEntries(
      (["api-key", "anthropic", "gemini"] as const).map((provider) => {
        const own = scope(bot, provider),
          all = scope(everyone, provider);
        return [
          provider,
          {
            // Whose key this bot would use: its own, or everyone's.
            own: stored(own),
            stored: stored(own) || stored(all),
            unlocked: !!apiKey(bot, provider),
          },
        ];
      }),
    ) as Record<
      "api-key" | "anthropic" | "gemini",
      { own: boolean; stored: boolean; unlocked: boolean }
    >,
    canLogin:
      process.platform === "darwin" && process.env.TEST_WORKSPACE !== "1",
  };
}
