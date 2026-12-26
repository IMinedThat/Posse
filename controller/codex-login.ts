import { execFile, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { userInfo } from "node:os";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { conversation } from "./claude.ts";
import { ReplyError } from "./endings.ts";
import { Catalog, CatalogError } from "./providers.ts";
import { root } from "./workspace.ts";
import { replyTime, type Message, type Usage } from "./inference.ts";

// Until 2026-12-23 a ChatGPT plan was reached through OpenAI's own Codex, with
// a login in the keychain. New sign-ins go to ChatGPT itself. An earlier one is
// kept where it is and serves every bot until then.
const pointer = root + "/account-home";
const valid = /^account-(?:main|scout|[0-9a-f-]{36})$/;
const folders = () =>
  existsSync(root) ? readdirSync(root).filter((name) => valid.test(name)) : [];
function chosen() {
  try {
    const name = readFileSync(pointer, "utf8").trim();
    return valid.test(name) ? name : undefined;
  } catch {}
}
const testing = () => process.env.TEST_WORKSPACE === "1";

// The bot only talks here, so everything Codex could do on this Mac is off and
// none of its coding instructions are sent.
const settings = `cli_auth_credentials_store = "keyring"
web_search = "disabled"
project_doc_max_bytes = 0
include_environment_context = false
include_permissions_instructions = false
include_apps_instructions = false
include_collaboration_mode_instructions = false
[tools]
view_image = false
[agents]
enabled = false
[skills]
include_instructions = false
[analytics]
enabled = false
[features]
${[
  "shell_tool",
  "unified_exec",
  "plugins",
  "apps",
  "image_generation",
  "browser_use",
  "computer_use",
  "goals",
  "hooks",
]
  .map((name) => name + " = false")
  .join("\n")}
`;
function options(name: string) {
  const dir = root + "/" + name;
  mkdirSync(dir + "/work", { recursive: true, mode: 0o700 });
  const file = dir + "/config.toml";
  // Another reply may be starting from this file right now.
  if (!existsSync(file) || readFileSync(file, "utf8") !== settings)
    writeFileSync(file, settings, { mode: 0o600 });
  // macOS looks for the person's keychain under the home folder it is given.
  // Without this link a finished sign-in can't be saved.
  if (process.platform === "darwin") {
    mkdirSync(dir + "/Library", { recursive: true, mode: 0o700 });
    try {
      symlinkSync(
        userInfo().homedir + "/Library/Keychains",
        dir + "/Library/Keychains",
      );
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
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
async function holds(name: string) {
  try {
    const r = await promisify(execFile)("codex", ["login", "status"], {
      ...options(name),
      timeout: 5000,
    });
    return /logged in (?:using|with) chatgpt/i.test(r.stdout + r.stderr);
  } catch {
    return false;
  }
}
// The folder with the login, or nothing while signed out.
async function account() {
  const known = chosen();
  if (known)
    return existsSync(root + "/" + known) && (await holds(known))
      ? known
      : undefined;
  // The sign-in used last comes first. Checking one can rewrite its
  // settings, so the order has to be settled before that.
  const used = (name: string) => {
    try {
      return statSync(root + "/" + name + "/config.toml").mtimeMs;
    } catch {
      return 0;
    }
  };
  const names = folders()
    .map((name) => ({ name, at: used(name) }))
    .sort((a, b) => b.at - a.at);
  const found = await Promise.all(names.map(({ name }) => holds(name)));
  const name = names[found.indexOf(true)]?.name;
  if (name) writeFileSync(pointer, name, { mode: 0o600 });
  return name;
}

export const codexSignedIn = async () => !!(await account());
const leave = (name: string) =>
  promisify(execFile)("codex", ["logout"], {
    ...options(name),
    timeout: 10000,
  });
export async function codexSignout() {
  await Promise.all(folders().map(leave));
  rmSync(pointer, { force: true });
}
// Deleting a bot ends a login only that bot had, never the one others use.
export function forgetCodex(bot: string) {
  const name = "account-" + bot;
  if (!folders().includes(name)) return;
  void account().then(async (shared) => {
    if (shared === name) return;
    await leave(name).catch(() => {});
    rmSync(root + "/" + name, { recursive: true, force: true });
  });
}

function serve(name: string, signal?: AbortSignal, timeout?: number) {
  const child = spawn("codex", ["app-server"], {
    ...options(name),
    signal,
    timeout,
  });
  child.stderr.resume();
  child.stdin.on("error", () => {});
  child.on("error", () => {});
  const send = (packet: object) =>
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...packet }) + "\n");
  send({
    id: 1,
    method: "initialize",
    params: { clientInfo: { name: "personal_ai", version: "0.1.0" } },
  });
  return { child, send };
}
async function* rows(stream: NodeJS.ReadableStream) {
  for await (const line of createInterface({ input: stream }))
    try {
      yield JSON.parse(line);
    } catch {}
}
// Some of its reasons come with details, as the only key of an object.
function problem(why?: unknown) {
  const info = why && typeof why === "object" ? Object.keys(why)[0] : why;
  if (info === "usageLimitExceeded" || info === "rateLimitExceeded")
    return new ReplyError(
      "limit",
      "You’ve reached your ChatGPT plan’s limit. Try again later.",
    );
  if (info === "unauthorized")
    return new ReplyError(
      "signin",
      "ChatGPT didn’t accept the sign-in. Sign in again in Settings, under Accounts, then resend.",
    );
  if (info === "modelNotFound")
    return new ReplyError(
      "model",
      "Your ChatGPT plan doesn’t offer this model. Choose another from the model menu.",
    );
  return new ReplyError(
    /^(?:serverOverloaded|internalServerError|httpConnectionFailed|responseStream(?:ConnectionFailed|Disconnected)|responseTooManyFailedAttempts)$/.test(
      String(info),
    )
      ? "busy"
      : "unknown",
  );
}
export async function codexTurn(
  model: string,
  messages: Message[],
  signal: AbortSignal,
  write: (part: string) => void,
) {
  const name = await account();
  if (!name || signal.aborted)
    throw new ReplyError(
      "signin",
      "ChatGPT is signed out. Sign in again in Settings, under Accounts.",
    );
  const { system, prompt } = conversation(messages);
  const late = AbortSignal.timeout(replyTime);
  const { child, send } = serve(name, AbortSignal.any([signal, late]));
  let text = "",
    aside = "",
    usage: Usage | undefined;
  // Remarks on the way to an answer aren't the answer.
  const remarks = new Set<string>();
  try {
    for await (const row of rows(child.stdout)) {
      const { method, params } = row;
      // Nothing here needs permission, so whatever asks is turned down.
      if (method && row.id !== undefined)
        send({ id: row.id, error: { code: -32601, message: "Unavailable" } });
      else if (row.id !== undefined && row.error) throw problem();
      else if (row.id === 1) {
        send({ method: "initialized" });
        send({
          id: 2,
          method: "thread/start",
          params: {
            model,
            cwd: options(name).cwd,
            approvalPolicy: "never",
            sandbox: "read-only",
            ephemeral: true,
            baseInstructions: system,
          },
        });
      } else if (row.id === 2)
        send({
          id: 3,
          method: "turn/start",
          params: {
            threadId: row.result.thread.id,
            input: [{ type: "text", text: prompt, text_elements: [] }],
          },
        });
      else if (method === "item/started") {
        if (params.item.phase === "commentary") remarks.add(params.item.id);
      } else if (method === "item/agentMessage/delta") {
        if (remarks.has(params.itemId)) aside += params.delta;
        else {
          text += params.delta;
          write(params.delta);
        }
      } else if (method === "item/completed") {
        // Some answers arrive whole.
        const { item } = params;
        if (item.type === "agentMessage" && !text && !remarks.has(item.id)) {
          text = item.text;
          if (text) write(text);
        }
      } else if (method === "thread/tokenUsage/updated") {
        const u = params.tokenUsage.total;
        usage = {
          input: u.inputTokens,
          output: u.outputTokens,
          cached: u.cachedInputTokens,
        };
      } else if (method === "error") {
        // A second try would repeat what is already on screen.
        if (!params.willRetry || text)
          throw problem(params.error?.codexErrorInfo);
      } else if (method === "turn/completed") {
        if (params.turn.status !== "completed")
          throw problem(params.turn.error?.codexErrorInfo);
        if (!text.trim() && aside.trim()) write((text = aside));
        if (!text.trim()) throw problem();
        return usage;
      }
    }
    throw late.aborted ? new ReplyError("time") : problem();
  } finally {
    child.stdin.end();
    child.kill();
  }
}

// Ask Codex which models this plan offers. This doesn't send a message.
export async function codexModels() {
  const name = await account();
  if (!name) throw new CatalogError("access");
  const { child, send } = serve(name, undefined, 15000);
  try {
    const catalog = new Catalog();
    let usual: string | undefined;
    let requestId = 1;
    for await (const message of rows(child.stdout)) {
      if (message.id !== requestId) continue;
      if (message.error) break;
      if (requestId === 1) {
        send({ method: "initialized" });
        send({ id: ++requestId, method: "model/list", params: { limit: 100 } });
        continue;
      }
      for (const row of message.result.data) {
        if (!row?.hidden)
          catalog.add(
            row?.model,
            row?.displayName === row?.model ? undefined : row?.displayName,
            row?.description,
          );
        if (row?.isDefault) usual = row.model;
      }
      const cursor = catalog.next(message.result.nextCursor);
      if (!cursor) {
        // The account's usual model comes first.
        const found = catalog.models();
        return found.sort((a, b) => +(b.id === usual) - +(a.id === usual));
      }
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
