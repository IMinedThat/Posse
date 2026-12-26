import { ReplyError } from "./endings.ts";
import { hermesBinary } from "./hermes.ts";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  writeFileSync,
  accessSync,
  constants,
} from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import type { Agent, Signal } from "../lab/contracts.ts";

export const names: Record<string, string> = {
  codex: "Codex",
  hermes: "Hermes",
  claude: "Claude Code",
  gemini: "Gemini CLI",
  opencode: "OpenCode",
};
// People choose a model, never an engine. Every new bot runs on this one.
export const standard = "codex";
export function binary(engine: string) {
  if (engine === "hermes") return hermesBinary();
  if (!Object.hasOwn(names, engine)) return;
  for (const dir of [
    resolve(".lab/engines/node_modules/.bin"),
    ...(process.env.PATH ?? "").split(":"),
  ]) {
    if (!dir.startsWith("/")) continue;
    const path = join(dir, engine);
    try {
      accessSync(path, constants.X_OK);
      return path;
    } catch {}
  }
}
export const engines = () =>
  Object.entries(names).map(([id, label]) => ({
    id,
    label,
    installed: !!binary(id),
  }));
export function cli(
  engine: string,
  home: string,
  base: string,
  emit: (s: Signal) => void,
): Agent & { session: () => string } {
  const executable = binary(engine);
  if (!executable) throw Error("Engine not installed");
  mkdirSync(home, { recursive: true });
  const cwd = resolve(home, "session");
  mkdirSync(cwd, { recursive: true, mode: 0o700 });
  let session: string = randomUUID();
  const env: NodeJS.ProcessEnv = {
    TMPDIR: cwd,
    HOME: cwd,
    PATH: process.env.PATH,
    LANG: "en_US.UTF-8",
    XDG_CONFIG_HOME: cwd + "/config",
    XDG_DATA_HOME: cwd + "/data",
    XDG_CACHE_HOME: cwd + "/cache",
    DO_NOT_TRACK: "1",
    NO_COLOR: "1",
    CI: "1",
  };
  let args: string[];
  if (engine === "claude") {
    Object.assign(env, {
      CLAUDE_CONFIG_DIR: cwd,
      ANTHROPIC_API_KEY: "local-only",
      ANTHROPIC_BASE_URL: base.slice(0, -3),
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    });
    args = [
      "--bare",
      "-p",
      "--tools",
      "",

      "--model",
      "claude-sonnet-4-5",
      "--output-format",
      "json",
      "--max-turns",
      "1",
    ];
  } else if (engine === "gemini") {
    Object.assign(env, {
      GEMINI_API_KEY: "local-only",
      GOOGLE_GEMINI_BASE_URL: base.slice(0, -3),
      GEMINI_CLI_NO_RELAUNCH: "true",
      GEMINI_TELEMETRY_ENABLED: "false",
    });
    mkdirSync(cwd + "/.gemini", { recursive: true });
    writeFileSync(
      cwd + "/.gemini/settings.json",
      JSON.stringify({
        security: { auth: { selectedType: "gemini-api-key" } },
        general: {
          enableAutoUpdate: false,
          enableAutoUpdateNotification: false,
        },
        privacy: { usageStatisticsEnabled: false },
        tools: { core: [] },
      }),
    );
    args = [
      "--skip-trust",
      "--output-format",
      "json",
      "-m",
      "gemini-2.5-flash",
      "-p",
      "Answer the request.",
    ];
  } else {
    Object.assign(env, {
      OPENCODE_DISABLE_MODELS_FETCH: "true",
      OPENCODE_DISABLE_AUTOUPDATE: "true",
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        permission: { "*": "deny" },
        enabled_providers: ["local"],
        provider: {
          local: {
            npm: "@ai-sdk/openai-compatible",
            name: "Local",
            options: { baseURL: base, apiKey: "local-only" },
            models: { qwen: { name: "Qwen" } },
          },
        },
      }),
    });
    args = [
      "run",
      "--pure",
      "--format",
      "json",
      "--model",
      "local/qwen",
      "--title",
      "Posse",
    ];
  }
  let stop = () => {};
  return {
    session: () => session,
    async open(saved) {
      if (saved === "stateless") saved = undefined;
      if (saved && !/^[a-zA-Z0-9_-]{1,128}$/.test(saved))
        throw Error("Invalid session");
      if (saved) session = saved;
      if (engine === "opencode") {
        if (saved) args.push("--session", saved);
      } else args.push(saved ? "--resume" : "--session-id", session);
      return session;
    },
    async send(prompt) {
      const program =
        process.platform === "darwin" ? "/usr/bin/sandbox-exec" : executable;
      const prefix =
        process.platform === "darwin"
          ? [
              "-p",
              '(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:*"))',
              executable,
            ]
          : [];
      const child = spawn(program, [...prefix, ...args], { cwd, env });
      const done = new Promise<number | null>((ok) => {
        child.once("error", () => ok(-1));
        child.once("close", ok);
      });
      child.stdin.on("error", () => {});
      child.stdin.end(prompt);
      child.stderr.resume();
      stop = () => {
        child.kill("SIGKILL");
      };
      let late = false;
      const timeout = setTimeout(() => {
        late = true;
        stop();
      }, 60000);
      let reported = "";
      let text = "",
        raw = "";
      for await (const line of createInterface({ input: child.stdout })) {
        if (engine === "opencode") {
          try {
            const data = JSON.parse(line);
            if (
              typeof data.sessionID === "string" &&
              /^ses_[A-Za-z0-9_-]+$/.test(data.sessionID)
            )
              reported = data.sessionID;
            if (data.type === "text") text += data.part.text;
          } catch {}
        } else raw += line + "\n";
      }
      const code = await done;
      clearTimeout(timeout);
      if (late) throw new ReplyError("time");
      if (engine !== "opencode") {
        try {
          const value = JSON.parse(raw);
          if (!value.is_error && !value.error)
            text = value.response ?? value.result;
        } catch {}
      }
      if (engine === "opencode") {
        if (!reported || (session.startsWith("ses_") && session !== reported))
          throw Error("Missing session");
        session = reported;
      }
      if (code !== 0 || typeof text !== "string" || !text.trim())
        throw Error("Engine returned no reply");
      emit({ kind: "text", value: text });
      emit({ kind: "done", value: "completed" });
    },
    async cancel() {
      stop();
    },
    async close() {
      stop();
    },
  };
}
