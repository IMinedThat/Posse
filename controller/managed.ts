import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { ConnectionError, digest } from "./native.ts";
import { inspect } from "./remote.ts";

export function nativeEngine(engine: string): engine is "codex" | "hermes" {
  return engine === "codex" || engine === "hermes";
}
export function capabilities(engine: string) {
  const direct = nativeEngine(engine);
  return {
    clock: direct ? "Native stdio" : "App stdio",
    docs: direct ? "Native HTTPS" : "App HTTPS",
    learn: direct ? "Native HTTPS" : "App HTTPS",
    grafana: direct ? "Native stdio" : null,
    custom: direct ? "Native via guarded relay" : "App HTTPS",
  };
}

function verify(schema: string, expected: string | null) {
  if (expected && expected !== schema)
    throw new ConnectionError(
      "The tool changed. Review the update before running again.",
    );
}
// Fixed bundled executable only. No shell, inherited account environment or user command.
async function clock(signal: AbortSignal, expected: string | null) {
  const child = spawn(process.execPath, [resolve("controller/clock.mjs")], {
    signal,
    env: { TZ: process.env.TZ },
    stdio: ["pipe", "pipe", "ignore"],
  });
  child.on("error", () => {});
  child.stdin.on("error", () => {});
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  let seq = 0;
  async function call(method: string, params: object, notification = false) {
    const id = notification ? undefined : ++seq;
    child.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n",
    );
    if (notification) return;
    const line = await lines.next();
    if (line.done) throw Error();
    const packet = JSON.parse(line.value);
    if (packet.id !== id || !packet.result) throw Error();
    return packet.result;
  }
  try {
    await call("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "Posse", version: "1" },
    });
    await call("notifications/initialized", {}, true);
    const [def] = (await call("tools/list", {})).tools;
    if (def.name !== "current_time" || !def.annotations.readOnlyHint)
      throw Error();
    const schema = digest(JSON.stringify(def));
    verify(schema, expected);
    const result = (await call("tools/call", { name: def.name, arguments: {} }))
      .content[0].text;
    return { schema, result };
  } finally {
    child.stdin.end();
    child.kill();
  }
}
export async function managedRead(
  row: {
    provider: string;
    url: string;
    tool: string;
    pin: string;
    schema_hash: string | null;
  },
  args: object,
  signal: AbortSignal,
  token?: string,
) {
  if (row.provider === "clock") return clock(signal, row.schema_hash);
  const remote = await inspect(row.url, signal, token);
  const tool = remote.tools.find((t) => t.name === row.tool);
  if (!tool)
    throw new ConnectionError(
      "Tool unavailable. Review the server’s current tools.",
    );
  verify(tool.fingerprint, row.pin || row.schema_hash);
  const response = await remote.call(row.tool, args);
  if (response.isError)
    throw new ConnectionError(
      "The server rejected the read. Check access and inputs.",
    );
  const result = response.content
    .filter((part: any) => part.type === "text")
    .map((part: any) => part.text)
    .join("\n");
  return { schema: tool.fingerprint, result };
}
