import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scrypt,
} from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { createInterface } from "node:readline";
import { Catalog, CatalogError, googleKey } from "./providers.ts";
import { root } from "./workspace.ts";
import type { Message, Usage } from "./inference.ts";
const unlocked = new Map<string, string>();
const file = (bot: string) => root + "/vault-" + bot;
export const scope = (bot: string, provider: string) =>
  provider === "gemini"
    ? bot + "-gemini"
    : provider === "anthropic"
      ? bot + "-anthropic"
      : bot;
export const apiKey = (bot: string, provider = "api-key") =>
  unlocked.get(scope(bot, provider));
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
  if (op === "lock" || op === "forget") {
    unlocked.delete(bot);
    if (op === "forget") rmSync(file(bot), { force: true });
    return 200;
  }
  if (
    typeof passphrase !== "string" ||
    passphrase.length < 12 ||
    passphrase.length > 256
  )
    return 400;
  if (op === "store") {
    if (existsSync(file(bot))) return 409;
    if (
      typeof value !== "string" ||
      !(bot.endsWith("-gemini")
        ? googleKey(value)
        : /^sk-[\w-]{16,512}$/.test(value))
    )
      return 400;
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
    unlocked.set(
      bot,
      Buffer.concat([
        decipher.update(b.subarray(44)),
        decipher.final(),
      ]).toString(),
    );
    return 200;
  } catch {
    return 403;
  }
}
const authDir = (bot: string) => root + "/account-" + bot;
function options(bot: string) {
  const dir = authDir(bot);
  mkdirSync(dir + "/work", { recursive: true, mode: 0o700 });
  writeFileSync(
    dir + "/config.toml",
    'cli_auth_credentials_store = "keyring"\n',
    { mode: 0o600 },
  );
  return {
    cwd: dir + "/work",
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      CODEX_HOME: dir,
      LANG: "en_US.UTF-8",
    },
  };
}
const logins = new Map<string, ReturnType<typeof spawn>>();
export function clearBotAccount(id: string) {
  logins.get(id)?.kill();
  for (const provider of ["api-key", "anthropic", "gemini"]) {
    const key = scope(id, provider);
    unlocked.delete(key);
    rmSync(file(key), { force: true });
  }
  rmSync(authDir(id), { recursive: true, force: true });
}
export async function signedIn(bot: string) {
  if (!existsSync(authDir(bot))) return false;
  try {
    const r = await promisify(execFile)("codex", ["login", "status"], {
      ...options(bot),
      timeout: 5000,
    });
    return /logged in using chatgpt|logged in with chatgpt/i.test(
      r.stdout + r.stderr,
    );
  } catch {
    return false;
  }
}
export async function account(bot: string, op: string) {
  if (
    op === "signin" &&
    process.platform === "darwin" &&
    process.env.TEST_WORKSPACE !== "1"
  ) {
    if (logins.has(bot)) return 409;
    const child = spawn("codex", ["login"], {
      ...options(bot),
      stdio: "ignore",
      timeout: 180000,
    });
    logins.set(bot, child);
    child.on("error", () => {});
    child.on("close", () => logins.delete(bot));
    return 202;
  }
  if (op === "signout") {
    logins.get(bot)?.kill();
    try {
      await promisify(execFile)("codex", ["logout"], {
        ...options(bot),
        timeout: 10000,
      });
      return 200;
    } catch {
      return 503;
    }
  }
  return 400;
}
export async function credentials(bot: string) {
  return {
    stored: existsSync(file(bot)),
    geminiStored: existsSync(file(scope(bot, "gemini"))),
    geminiUnlocked: !!apiKey(bot, "gemini"),
    anthropicStored: existsSync(file(scope(bot, "anthropic"))),
    anthropicUnlocked: !!apiKey(bot, "anthropic"),
    unlocked: unlocked.has(bot),
    subscription: await signedIn(bot),
    signing: logins.has(bot),
    canLogin:
      process.platform === "darwin" && process.env.TEST_WORKSPACE !== "1",
  };
}
export async function subscription(
  bot: string,
  model: string,
  messages: Message[],
  signal: AbortSignal,
) {
  if (!(await signedIn(bot)) || signal.aborted) throw Error("Sign in required");
  const proc = spawn(
    "codex",
    [
      "exec",
      "--ephemeral",
      "--json",
      "--skip-git-repo-check",
      "--ignore-rules",
      "--sandbox",
      "read-only",
      "--disable",
      "shell_tool",
      "--disable",
      "unified_exec",
      "--disable",
      "plugins",
      "-c",
      'web_search="disabled"',
      "-m",
      model,
      "-",
    ],
    { ...options(bot), signal, timeout: 120000 },
  );
  const exit = new Promise<number | null>((ok) => {
    proc.once("error", () => ok(-1));
    proc.once("close", ok);
  });
  proc.stderr.resume();
  proc.stdin.on("error", () => {});
  proc.stdin.end(
    "Answer only in text. Do not use any tools. Conversation follows as JSON:\n" +
      JSON.stringify(messages),
  );
  let text = "",
    usage: Usage | undefined,
    done = false;
  for await (const line of createInterface({ input: proc.stdout })) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (row.type === "item.completed" && row.item?.type === "agent_message")
      text += row.item.text;
    if (row.type === "turn.completed") {
      done = true;
      if (row.usage)
        usage = {
          input: row.usage.input_tokens,
          output: row.usage.output_tokens,
          cached: row.usage.cached_input_tokens ?? 0,
        };
    }
  }
  if ((await exit) !== 0 || !done || !text.trim())
    throw Error("Subscription turn failed");
  return { text, usage };
}

// Query the account's own Codex installation, without starting a thread or turn.
export async function subscriptionModels(bot: string) {
  if (!(await signedIn(bot))) throw new CatalogError("access");
  const child = spawn("codex", ["app-server"], {
    ...options(bot),
    timeout: 15000,
  });
  child.stderr.resume();
  child.stdin.on("error", () => {});
  child.on("error", () => {});
  function send(packet: object) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...packet }) + "\n");
  }
  try {
    send({
      id: 1,
      method: "initialize",
      params: { clientInfo: { name: "personal_ai", version: "0.1.0" } },
    });
    const catalog = new Catalog();
    let requestId = 1;
    for await (const line of createInterface({ input: child.stdout })) {
      const message = JSON.parse(line);
      if (message.id !== requestId) continue;
      if (message.error) break;
      if (requestId === 1) {
        send({ method: "initialized" });
        send({ id: ++requestId, method: "model/list", params: { limit: 100 } });
        continue;
      }
      for (const row of message.result.data) {
        if (!row?.hidden) catalog.add(row?.model);
      }
      const cursor = catalog.next(message.result.nextCursor);
      if (!cursor) return catalog.models();
      send({
        id: ++requestId,
        method: "model/list",
        params: { limit: 100, cursor },
      });
    }
    throw Error("No models");
  } finally {
    child.stdin.end();
    child.kill();
  }
}
