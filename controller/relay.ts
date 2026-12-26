import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { Tool } from "./inference.ts";
import { ConnectionError } from "./native.ts";

// Runs one request from a model. It always gets an answer it can work with.
export async function use(
  tools: Tool[],
  name: string,
  args: unknown,
  signal: AbortSignal,
): Promise<{ output: string; failed: boolean }> {
  const tool = tools.find((t) => t.name === name);
  if (!tool || !args || typeof args !== "object" || Array.isArray(args))
    return { output: "That tool isn’t available.", failed: true };
  signal.throwIfAborted();
  try {
    const output = await tool.run(args as Record<string, unknown>, signal);
    return { output: output.slice(0, 24000), failed: false };
  } catch (e) {
    signal.throwIfAborted();
    return {
      output:
        e instanceof ConnectionError
          ? e.message
          : "This didn’t work, or it’s no longer allowed for this bot.",
      failed: true,
    };
  }
}

// Claude Code asks for tools over MCP. This serves one reply, to that reply
// alone, and closes with it.
export async function serve(tools: Tool[], signal: AbortSignal) {
  const token = randomUUID() + randomUUID();
  // Nobody hears the answer once the reply is over or its program gave up on a
  // tool. What the tool was waiting for ends with it, such as an open question.
  const over = new AbortController();
  const calls = new Map<unknown, AbortController>();
  const server = createServer(async (req, res) => {
    const gone = new AbortController();
    res.once("close", () => gone.abort());
    try {
      if (req.headers.authorization !== "Bearer " + token)
        return void res.writeHead(401).end();
      if (req.method !== "POST") return void res.writeHead(405).end();
      req.setEncoding("utf8");
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 200000) return void res.writeHead(413).end();
      }
      const { id, method, params } = JSON.parse(raw);
      if (id == null) {
        // Giving up is a message of its own. The first request stays open.
        if (method === "notifications/cancelled")
          calls.get(params?.requestId)?.abort();
        return void res.writeHead(202).end();
      }
      let result: object | undefined;
      if (method === "initialize")
        result = {
          protocolVersion: params.protocolVersion,
          serverInfo: { name: "Posse", version: "1" },
          capabilities: { tools: {} },
        };
      else if (method === "ping") result = {};
      else if (method === "tools/list")
        result = {
          tools: tools.map(({ name, description, parameters, write }) => ({
            name,
            description,
            inputSchema: parameters,
            annotations: { readOnlyHint: !write },
          })),
        };
      else if (method === "tools/call") {
        calls.set(id, gone);
        const { output, failed } = await use(
          tools,
          params.name,
          params.arguments ?? {},
          AbortSignal.any([signal, over.signal, gone.signal]),
        ).finally(() => calls.get(id) === gone && calls.delete(id));
        result = { content: [{ type: "text", text: output }], isError: failed };
      }
      res.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          jsonrpc: "2.0",
          id,
          ...(result
            ? { result }
            : { error: { code: -32601, message: "Unavailable" } }),
        }),
      );
    } catch {
      if (!res.headersSent) res.writeHead(gone.signal.aborted ? 202 : 500);
      res.end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("No address");
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    token,
    close() {
      over.abort();
      server.close();
      server.closeAllConnections();
    },
  };
}
