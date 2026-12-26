import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import { create, type Engine } from "../lab/adapter.ts";
import { respond } from "../lab/protocol.ts";
import type { Binding } from "../lab/connectors.ts";

export class ConnectionError extends Error {}
// Nothing was refused. The service didn't answer, so asking again can help.
export class Unreachable extends ConnectionError {}
// It needed the person's yes and didn't get it, so nothing was changed.
export class NotApproved extends ConnectionError {
  constructor(
    readonly how: "declined" | "late" | "over",
    text: string,
  ) {
    super(text);
  }
}
// Refused after it was announced and before anything went out. Only for code that
// knows this for certain, because the chat then says that nothing was done.
export class NotSent extends ConnectionError {}
export function digest(data: string | Buffer) {
  return createHash("sha256").update(data).digest("hex");
}

// Only the selected MCP tool can be emitted. No chat, model, or shell request participates.
export async function nativeRead(
  root: string,
  engine: Engine,
  binding: Binding,
  signal: AbortSignal,
  tool: string,
  args: object,
  expected?: string,
  template?: string,
) {
  const route = "/" + randomUUID();
  let stage = 0,
    result = "",
    schema = "",
    problem = "",
    done = false;
  const server = createServer(async (req, res) => {
    try {
      const chat = engine === "hermes";
      if (
        signal.aborted ||
        req.method !== "POST" ||
        req.url !== route + (chat ? "/v1/chat/completions" : "/v1/responses")
      )
        return void res.writeHead(404).end();
      req.setEncoding("utf8");
      let raw = "";
      for await (const part of req) {
        raw += part;
        if (raw.length > 4_000_000) throw Error();
      }
      const b = JSON.parse(raw);
      const id = "resp_" + randomUUID();
      const tools = (b.tools ?? []).map((t: any) => t.function ?? t);
      const match =
        tools.find((t: any) => t.name === "mcp__notes__" + tool) ??
        tools.find((t: any) => t.name === "mcp__notes");
      if (stage === 0) {
        const definition =
          match?.tools?.find((t: any) => t.name === tool) ??
          (match?.name === "mcp__notes__" + tool ? match : undefined);
        if (!definition)
          problem =
            "The engine did not discover this tool. Check the server and repair the connection.";
        else {
          schema = digest(JSON.stringify(definition));
          if (expected && schema !== expected)
            problem =
              "The tool definition changed. Review it before reconnecting.";
          if (!problem) {
            stage = 1;
            await respond(
              res,
              chat,
              b.stream,
              id,
              {
                name: chat ? match.name : tool,
                arguments: JSON.stringify(args),
                mcp: true,
              },
              "",
              [],
            );
            return;
          }
        }
      } else if (stage === 1) {
        const outputs = (b.messages ?? b.input).filter(
          (m: any) => m.role === "tool" || m.type === "function_call_output",
        );
        const payload = outputs.at(-1)?.content ?? outputs.at(-1)?.output;
        result = Array.isArray(payload)
          ? payload
              .map((x) => x.text ?? "")
              .filter((x) => !x.startsWith("Wall time:"))
              .join("\n")
          : String(payload ?? "");
        if (chat && result.startsWith("<untrusted_tool_result ")) {
          result = result
            .slice(result.indexOf("\n\n") + 2)
            .replace(/<\/untrusted_tool_result>\s*$/, "")
            .trim();
          try {
            const parsed = JSON.parse(result);
            result = parsed.result ?? parsed.error ?? result;
            if (typeof result !== "string") result = JSON.stringify(result);
          } catch {}
        }
        stage = 2;
      }
      await respond(res, chat, b.stream, id, { arguments: "{}" }, "Finished.", [
        "Finished.",
      ]);
    } catch {
      res.destroy();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  let home: string | undefined;
  try {
    home = mkdtempSync(root + "/tool-");
    const addr = server.address();
    if (!addr || typeof addr === "string") throw Error();
    signal.throwIfAborted();
    const base = "http://127.0.0.1:" + addr.port + route + "/v1";
    const prepared = template
      ?.replace("http://127.0.0.1:1/v1", base)
      .replace("http://127.0.0.1:1/mcp", "url" in binding ? binding.url : "");
    const agent = create(
      engine,
      home,
      base,
      binding,
      (s) => {
        if (s.kind === "done") done = true;
      },
      prepared,
    );
    const abort = () => void agent.close().catch(() => {});
    signal.addEventListener("abort", abort, { once: true });
    try {
      await agent.open();
      signal.throwIfAborted();
      await agent.send("Run the selected read once.");
      signal.throwIfAborted();
      if (problem) throw new ConnectionError(problem);
      if (!done || stage !== 2 || !result)
        throw new ConnectionError(
          "The read did not finish. Check the service and try again.",
        );
      return { schema, result };
    } finally {
      signal.removeEventListener("abort", abort);
      await agent.close();
    }
  } finally {
    server.close();
    server.closeAllConnections();
    if (home) rmSync(home, { recursive: true, force: true });
  }
}
