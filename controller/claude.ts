import { execFile, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { promisify } from "node:util";
import { createInterface } from "node:readline";
import { binary } from "./cli.ts";
import { Catalog, CatalogError } from "./providers.ts";
import {
  claudePicture,
  type Extras,
  type Message,
  type Picture,
  type Usage,
} from "./inference.ts";
import { serve } from "./relay.ts";
import { root } from "./workspace.ts";

// A Claude plan is only reached through the person's own, unmodified Claude
// Code. It signs in on Anthropic's page and keeps the login. Posse asks it
// whether someone is signed in and never reads, copies or stores that login.
const testing = () => process.env.TEST_WORKSPACE === "1";
const environment = () => ({
  PATH: process.env.PATH,
  HOME: process.env.HOME ?? homedir(),
  USER: userInfo().username,
  TMPDIR: tmpdir(),
  LANG: "en_US.UTF-8",
  ...(process.env.CLAUDE_CONFIG_DIR && {
    CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR,
  }),
  // The bot has its own instructions and memory. Nothing from the person's
  // coding setup, and no file they happen to mention, goes along.
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  CLAUDE_CODE_DISABLE_FILE_MENTIONS: "1",
  CLAUDE_CODE_DISABLE_ATTACHMENTS: "1",
  // A bot has a handful of tools, so it can see them all from the start.
  ENABLE_TOOL_SEARCH: "false",
});
const quiet = [
  "-p",
  "--output-format",
  "stream-json",
  "--verbose",
  "--permission-mode",
  "dontAsk",
  "--strict-mcp-config",
  "--setting-sources",
  "",
  "--disable-slash-commands",
  "--no-session-persistence",
];

// Claude Code may be signed in long before Posse is installed. That isn't a yes
// to using it here, so the person says so once.
const consent = root + "/claude.json";
const allowed = (): boolean | undefined => {
  try {
    return JSON.parse(readFileSync(consent, "utf8")).use === true;
  } catch {}
};
const allow = (use: boolean) =>
  writeFileSync(consent, JSON.stringify({ use }), { mode: 0o600 });
// Bots that already answer through Claude had their yes before this question.
export function keepClaude() {
  if (allowed() === undefined) allow(true);
}
export function claudeSignout() {
  dismiss();
  allow(false);
  return 200;
}

let login: ReturnType<typeof spawn> | undefined,
  failed = false;
export async function claudeStatus() {
  const program = testing() ? undefined : binary("claude");
  let signedIn = false,
    plan = "";
  if (program)
    try {
      const { stdout } = await promisify(execFile)(
        program,
        ["auth", "status", "--json"],
        { env: environment(), timeout: 8000 },
      );
      const status = JSON.parse(stdout);
      // Someone signed in with a key would be billed by use, not by plan.
      signedIn = status.loggedIn === true && status.authMethod === "claude.ai";
      if (/^[a-z]{2,12}$/.test(status.subscriptionType))
        plan = status.subscriptionType.replace(/^./, (x: string) =>
          x.toUpperCase(),
        );
    } catch {}
  return {
    claude: signedIn && allowed() === true,
    // Signed in to Claude Code, whether or not Posse may use it. Never who.
    claudeFound: signedIn,
    claudePlan: signedIn ? plan : "",
    claudeInstalled: !!program,
    claudeSigning: !!login,
    claudeFailed: failed && !signedIn,
  };
}
export async function claudeSignin(another = false) {
  const program = binary("claude");
  if (testing() || process.platform !== "darwin" || !program) return 400;
  if (login) return 409;
  if (!another && (await claudeStatus()).claudeFound) {
    allow(true);
    return 200;
  }
  if (login) return 409;
  failed = false;
  // Opens Anthropic's own page in the browser and finishes there.
  const child = (login = spawn(program, ["auth", "login"], {
    env: environment(),
    stdio: "ignore",
    timeout: 180000,
  }));
  const over = (code: number | null) => {
    if (login !== child) return;
    login = undefined;
    failed = code !== 0;
    if (!failed) allow(true);
  };
  child.on("error", () => over(-1));
  child.on("close", over);
  return 202;
}

// An explanation that is safe to show in the chat.
// Something about the person’s plan that they can act on.
export class PlanError extends Error {}

type Started = {
  child: ReturnType<typeof launch>["child"];
  exit: Promise<number | null>;
};
function launch(args: string[], timeout = 300000, connection?: object) {
  const program = binary("claude");
  if (!program) throw new PlanError("Claude Code isn’t installed anymore.");
  // An empty folder, so no project around it is described to the model.
  const cwd = mkdtempSync(tmpdir() + "/posse-claude-");
  // The way back to Posse is in a private file, because other programs can
  // read how this one was started.
  const file = connection && cwd + ".json";
  if (file)
    writeFileSync(file, JSON.stringify(connection), {
      mode: 0o600,
      flag: "wx",
    });
  const child = spawn(
    program,
    [...quiet, ...(file ? ["--mcp-config", file] : []), ...args],
    { cwd, env: environment(), timeout },
  );
  const exit = new Promise<number | null>((ok) => {
    child.once("error", () => ok(-1));
    child.once("close", ok);
  });
  void exit.then(() => {
    rmSync(cwd, { recursive: true, force: true });
    if (file) rmSync(file, { force: true });
  });
  child.stderr.resume();
  child.stdin.on("error", () => {});
  return { child, exit };
}
// Claude Code takes a moment to start. On a call the next one is started ahead
// of time and waits for something to be said. Nothing is sent until then.
let spare: (Started & { key: string }) | undefined;
export function dismiss() {
  spare?.child.kill();
  spare = undefined;
}
export function expect(model: string, system: string) {
  const args = answering(model, system, { quick: true });
  const key = JSON.stringify(args);
  if (spare?.key === key && spare.child.exitCode === null) return;
  dismiss();
  try {
    const next = { key, ...launch(args, 600000) };
    spare = next;
    void next.exit.then(() => {
      if (spare === next) spare = undefined;
    });
  } catch {}
}
function answering(
  model: string,
  system: string,
  { tools = [], web, sites = [], quick, effort }: Extras,
) {
  const own = [
    ...(web ? ["WebSearch"] : []),
    ...(sites.length ? ["WebFetch"] : []),
  ];
  const allowed = [
    ...(web ? ["WebSearch"] : []),
    ...sites.map((site) => `WebFetch(domain:${site})`),
    ...tools.map((tool) => "mcp__posse__" + tool.name),
  ];
  return [
    "--tools",
    own.join(","),
    ...(allowed.length ? ["--allowedTools", allowed.join(",")] : []),
    "--input-format",
    "stream-json",
    "--include-partial-messages",
    ...(quick || effort ? ["--effort", quick ? "low" : effort!] : []),
    "--model",
    model,
    "--system-prompt",
    system,
  ];
}
async function* rows(stream: NodeJS.ReadableStream) {
  for await (const line of createInterface({ input: stream }))
    try {
      yield JSON.parse(line);
    } catch {}
}

export function conversation(messages: Message[]) {
  const system = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n\n"),
    chat = messages.filter((m) => m.role !== "system"),
    last = chat.at(-1)?.content ?? "",
    // Pictures go along by number, since this is all one message.
    images: Picture[] = [],
    label = (m: Message) => {
      const from = images.length + 1;
      images.push(...(m.images ?? []));
      return images.length < from
        ? {}
        : { pictures: images.slice(from - 1).map((_, i) => from + i) };
    },
    earlier = chat.slice(0, -1).map((m) => ({
      role: m.role,
      content: m.content,
      ...label(m),
    }));
  const now = label(chat.at(-1) ?? { role: "user", content: "" });
  return {
    system,
    images,
    prompt:
      (earlier.length
        ? "Earlier in this chat, as JSON:\n" + JSON.stringify(earlier) + "\n\n"
        : "") +
      (earlier.some((m) => "pictures" in m) && "pictures" in now
        ? `Pictures from ${now.pictures![0]} on came with this message.\n\n`
        : "") +
      "The person’s message:\n" +
      last,
  };
}

export async function claudeTurn(
  model: string,
  messages: Message[],
  signal: AbortSignal,
  write: (part: string) => void,
  extras: Extras = {},
) {
  const { tools = [], doing = () => {}, outside } = extras;
  const { system, prompt, images } = conversation(messages);
  const args = answering(model, system, extras);
  const ready =
    spare?.key === JSON.stringify(args) && spare.child.exitCode === null
      ? spare
      : undefined;
  if (ready) spare = undefined;
  else if (!(await claudeStatus()).claude || signal.aborted)
    throw new PlanError(
      "Claude isn’t connected. Connect it in Settings, under Accounts.",
    );
  const relay = tools.length ? await serve(tools, signal) : undefined;
  const { child, exit } =
    ready ??
    launch(
      args,
      300000,
      relay && {
        mcpServers: {
          posse: {
            type: "http",
            url: relay.url,
            headers: { Authorization: "Bearer " + relay.token },
          },
        },
      },
    );
  const stop = () => child.kill();
  signal.addEventListener("abort", stop, { once: true });
  if (signal.aborted) stop();
  void exit.then(() => {
    signal.removeEventListener("abort", stop);
    relay?.close();
  });
  child.stdin.end(
    JSON.stringify({
      type: "user",
      message: {
        role: "user",
        content: [...images.map(claudePicture), { type: "text", text: prompt }],
      },
    }) + "\n",
  );
  let text = "",
    resets = 0,
    limited = false,
    done = false,
    denied = false,
    missing = false,
    // Another message after a search starts a new paragraph.
    fresh = false,
    usage: Usage | undefined;
  for await (const row of rows(child.stdout)) {
    const event = row.parent_tool_use_id ? undefined : row.event;
    const part = event?.delta;
    if (event?.type === "message_start") fresh = true;
    if (
      event?.type === "content_block_start" &&
      /tool_use$/.test(event.content_block?.type)
    ) {
      const { name } = event.content_block;
      const tool = tools.find((t) => "mcp__posse__" + t.name === name);
      if (/^Web(?:Search|Fetch)$/.test(name)) outside?.();
      doing(
        name === "WebSearch"
          ? "Searching the web…"
          : name === "WebFetch"
            ? "Opening the page…"
            : tool?.service
              ? (tool.write ? "Using " : "Checking ") + tool.service + "…"
              : (tool?.step ?? "Looking back in this chat…"),
      );
    }
    if (row.type === "stream_event" && part?.type === "text_delta") {
      if (fresh && text && !/\n\s*$/.test(text)) part.text = "\n\n" + part.text;
      fresh = false;
      text += part.text;
      write(part.text);
    }
    if (row.type === "rate_limit_event") {
      limited = row.rate_limit_info?.status === "rejected";
      resets = Number(row.rate_limit_info?.resetsAt) || 0;
    }
    if (row.type !== "result") continue;
    denied = [401, 403].includes(row.api_error_status);
    missing = row.api_error_status === 404;
    done = row.subtype === "success" && !row.is_error;
    if (done && !text && typeof row.result === "string") {
      text = row.result;
      write(text);
    }
    const u = row.usage;
    if (done && u)
      usage = {
        input:
          u.input_tokens +
          (u.cache_creation_input_tokens ?? 0) +
          (u.cache_read_input_tokens ?? 0),
        output: u.output_tokens,
        cached: u.cache_read_input_tokens ?? 0,
      };
  }
  if ((await exit) === 0 && done && text.trim()) return usage;
  if (limited)
    throw new PlanError(
      "You’ve reached your Claude plan’s limit." +
        (resets
          ? " It resets " +
            new Date(resets * 1000).toLocaleString("en-US", {
              weekday: "long",
              hour: "numeric",
              minute: "2-digit",
            }) +
            "."
          : " Try again later.") +
        " This message was not retried.",
    );
  if (missing)
    throw new PlanError(
      "Claude doesn’t offer this model to you. Choose another from the model menu.",
    );
  if (denied)
    throw new PlanError(
      "Claude didn’t accept this Mac’s sign-in. Sign in to Claude Code again, then resend.",
    );
  throw Error("Claude turn failed");
}

type Listed = {
  value?: string;
  resolvedModel?: string;
  displayName?: string;
  description?: string;
  supportedEffortLevels?: string[];
  overflow?: boolean;
};
// "opus" is whatever is newest that day. The exact model says which one it is.
const exact = (m: Listed) =>
  /^claude-[a-z0-9-]+$/.test(m.resolvedModel ?? "") ? m.resolvedModel : m.value;
const nicknames = new Map<string, string>();
// Posse used to save nicknames. Undefined when Claude Code can't say.
export async function exactClaude(nickname: string) {
  await claudeModels();
  return nicknames.get(nickname);
}
// Ask Claude Code which models this plan offers. This doesn't send a message.
export async function claudeModels() {
  if (!(await claudeStatus()).claude) throw new CatalogError("access");
  const { child } = launch(
    ["--tools", "", "--input-format", "stream-json"],
    15000,
  );
  try {
    child.stdin.write(
      JSON.stringify({
        type: "control_request",
        request_id: "models",
        request: { subtype: "initialize" },
      }) + "\n",
    );
    for await (const row of rows(child.stdout)) {
      if (row.type !== "control_response") continue;
      const list: Listed[] = row.response?.response?.models ?? [];
      const usual = list.find((m) => m.value === "default")?.resolvedModel;
      const catalog = new Catalog();
      nicknames.clear();
      for (const m of list) {
        if (m.value === "default") continue;
        const id = exact(m);
        if (m.value && id) nicknames.set(m.value, id);
        // "Opus 5.6 · For complex work" was a name and a note in one. Newer
        // versions of Claude Code keep them apart.
        const parts = String(m.description ?? "").split(" · ");
        const said = parts.length > 1 ? parts.shift() : m.displayName;
        catalog.add(
          id,
          /\d/.test(said ?? "") ? "Claude " + said : undefined,
          parts.join(" · "),
          { efforts: m.supportedEffortLevels, older: m.overflow },
        );
      }
      // The plan's usual model comes first.
      return catalog
        .models()
        .sort((a, b) => +(b.id === usual) - +(a.id === usual));
    }
    throw Error("No models");
  } finally {
    child.kill();
  }
}
