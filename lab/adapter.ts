import { hermesBinary } from "../controller/hermes.ts";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { existsSync, appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

export type Engine = "codex" | "hermes";
import type { Agent, Signal } from "./contracts.ts";
import { config, type Binding } from "./connectors.ts";
type Packet = Record<string, any>;
// In gateway-backed ACP, cancelling a card leaves it pending for other viewers.
export function hermesDenial(options: unknown) {
  const deny =
    Array.isArray(options) &&
    options.find(
      (opt) => opt?.kind === "reject_once" && opt.optionId === "deny",
    );
  return deny
    ? { outcome: "selected", optionId: "deny" }
    : { outcome: "cancelled" };
}

export function create(
  engine: Engine,
  home: string,
  base: string,
  binding: Binding | undefined,
  emit: (s: Signal) => void,
  prepared?: string,
): Agent {
  const codex = engine === "codex";
  if (
    !resolve(home).startsWith(
      resolve(process.env.PERSONAL_AI_DATA || ".lab") + "/",
    )
  )
    throw Error("Use a disposable lab profile");
  const work = home + "/work";
  mkdirSync(work, { recursive: true, mode: 0o700 });
  if (prepared !== undefined && prepared !== config(engine, base, binding))
    throw Error("Configuration changed");
  writeFileSync(
    home + (codex ? "/config.toml" : "/config.yaml"),
    prepared ?? config(engine, base, binding),
    { mode: 0o600 },
  );
  const command = codex ? "codex" : hermesBinary();
  if (!command)
    throw Error("Install the pinned Hermes runtime with sh deploy/hermes.sh");
  const proc = spawn(command, codex ? ["app-server"] : [], {
    cwd: work,
    env: {
      PATH: process.env.PATH,
      HOME: home,
      CODEX_HOME: home,
      HERMES_HOME: home,
      HERMES_DISABLE_LAZY_INSTALLS: "1",
      OPENAI_BASE_URL: base,
      OPENAI_API_KEY: "dummy",
      LAB_TOKEN: binding && "url" in binding ? binding.token : undefined,
      ...(binding && "grafana" in binding
        ? {
            GRAFANA_URL: binding.grafana,
            GRAFANA_SERVICE_ACCOUNT_TOKEN: binding.token,
          }
        : {}),
      LANG: "en_US.UTF-8",
    },
  });
  proc.stderr.resume();
  let busy = false,
    loading = true,
    serial = 0,
    session = "",
    turn = "",
    started = false,
    stopping = false,
    finish: ((status: string) => void) | undefined;
  const waiting = new Map<number, (packet: Packet) => void>();
  const write = (msg: Packet) =>
    proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  function call(method: string, params: Packet): Promise<any> {
    const id = ++serial;
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => {
        waiting.delete(id);
        fail(Error(method + " timeout"));
      }, 45000);
      waiting.set(id, (p) => {
        clearTimeout(timer);
        p.error ? fail(Error(method + " " + p.error.message)) : ok(p.result);
      });
      write({ id, method, params });
    });
  }
  const interrupt = () =>
    call("turn/interrupt", { threadId: session, turnId: turn });
  proc.stdin.on("error", () => proc.kill());
  proc.on("error", () => {
    for (const respond of waiting.values())
      respond({ error: { message: "engine unavailable" } });
    waiting.clear();
  });
  proc.on("exit", () => {
    for (const respond of waiting.values())
      respond({ error: { message: "engine exited" } });
    waiting.clear();
    finish?.("failed");
  });
  createInterface({ input: proc.stdout }).on("line", (line) => {
    let packet: Packet;
    try {
      packet = JSON.parse(line);
    } catch {
      return;
    }
    const { method, id, params: p } = packet;
    if (!method) {
      waiting.get(id)?.(packet);
      waiting.delete(id);
      return;
    }
    if (process.env.DEBUG)
      appendFileSync(
        home + "/events",
        method + " " + (p?.update?.sessionUpdate || p?.item?.type || "") + "\n",
      );
    if (id != null) {
      if (
        method === "session/request_permission" ||
        method.endsWith("/requestApproval")
      ) {
        emit({ kind: "approval", value: method });
        write({
          id,
          result: codex
            ? { decision: "decline" }
            : { outcome: hermesDenial(p?.options) },
        });
      } else write({ id, error: { code: -32601, message: "unsupported" } });
      return;
    }
    if (loading) return;
    const u = p?.update;
    if (
      method === "item/agentMessage/delta" ||
      u?.sessionUpdate === "agent_message_chunk"
    )
      emit({ kind: "text", value: p.delta ?? u.content.text ?? "" });
    if (
      (method === "item/started" && p.item.type === "mcpToolCall") ||
      u?.sessionUpdate === "tool_call"
    )
      emit({ kind: "tool", value: p.item?.tool ?? u.title });
    if (method === "turn/started") {
      turn = p.turn.id;
      started = true;
      if (stopping) void interrupt().catch(() => {});
    }
    if (method === "turn/completed" && p.turn.id === turn)
      finish?.(p.turn.status);
  });
  return {
    async open(saved) {
      await call(
        "initialize",
        codex
          ? { clientInfo: { name: "personal_lab", version: "0.1.0" } }
          : { protocolVersion: 1, clientCapabilities: {} },
      );
      if (codex) write({ method: "initialized" });
      const result = await call(
        codex
          ? saved
            ? "thread/resume"
            : "thread/start"
          : saved
            ? "session/load"
            : "session/new",
        codex
          ? { cwd: work, threadId: saved }
          : { cwd: work, mcpServers: [], sessionId: saved },
      );
      loading = false;
      return (session = saved ?? (codex ? result.thread.id : result.sessionId));
    },
    async send(prompt) {
      if (busy || !session)
        throw Error("Expected one active turn per open session");
      busy = true;
      started = stopping = false;
      try {
        let status;
        if (codex) {
          const done = new Promise<string>((ok) => (finish = ok));
          const res = await call("turn/start", {
            threadId: session,
            input: [{ type: "text", text: prompt }],
          });
          turn = res.turn.id;
          const timeout = setTimeout(() => finish?.("timeout"), 45000);
          status = await done;
          clearTimeout(timeout);
        } else
          status = (
            await call("session/prompt", {
              sessionId: session,
              prompt: [{ type: "text", text: prompt }],
            })
          ).stopReason;
        emit({
          kind: ["interrupted", "cancelled"].includes(status)
            ? "cancelled"
            : ["completed", "end_turn"].includes(status)
              ? "done"
              : "error",
          value: status,
        });
      } catch (e) {
        emit({ kind: "error", value: String(e) });
      } finally {
        busy = false;
        finish = undefined;
      }
    },
    async cancel() {
      if (!codex)
        write({ method: "session/cancel", params: { sessionId: session } });
      // Codex refuses this until it says the turn has started, which is a moment
      // after it was asked to. Without a second try the turn would go on.
      else if (busy && !started) stopping = true;
      else await interrupt();
    },
    async close() {
      if (!proc.pid || proc.exitCode !== null || proc.signalCode) return;
      const exited = once(proc, "exit");
      proc.kill();
      const timer = setTimeout(() => proc.kill("SIGKILL"), 1500);
      await exited;
      clearTimeout(timer);
      // The ACP viewer exits before its profile service. Let that service
      // retire before reusing a profile with different MCP grants.
      if (!codex) {
        for (let n = 0; n < 100 && existsSync(home + "/gateway.pid"); n++)
          await delay(100);
      }
    },
  };
}
