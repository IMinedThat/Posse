import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { respond } from "./protocol.ts";

export async function fixture() {
  const token = randomUUID();
  const calls: string[] = [];
  let mode = "reply";
  let pending = () => {};
  const server = createServer(async (req, res) => {
    try {
      let raw = "";
      for await (const part of req) raw += part;
      const b = JSON.parse(raw || "{}");
      const json = (data: unknown, status = 200) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(data));
      };
      if (req.url === "/mcp") {
        if (req.headers.authorization !== "Bearer " + token)
          return json({}, 401);
        const { id, method } = b;
        if (method) calls.push(method);
        if (req.method !== "POST") return json({}, 405);
        if (id == null) {
          res.writeHead(202);
          res.end();
          return;
        }
        const result =
          method === "initialize"
            ? {
                protocolVersion: b.params.protocolVersion,
                serverInfo: { name: "notes", version: "1" },
                capabilities: { tools: {} },
              }
            : method === "tools/list"
              ? {
                  tools: [
                    {
                      name: "read_note",
                      description: "Read the lab note",
                      inputSchema: { type: "object", properties: {} },
                      annotations: { readOnlyHint: true },
                    },
                  ],
                }
              : method === "tools/call"
                ? { content: [{ type: "text", text: "Ferry at ten" }] }
                : {};
        return json({ id, jsonrpc: "2.0", result });
      }

      if (req.url?.endsWith("/models"))
        return json({
          object: "list",
          data: [{ id: "local-test", object: "model" }],
        });
      if (!b.messages && !b.input) return json({}, 404);
      if (raw.includes("Offline ferry receipt")) calls.push("stdio receipt");
      const chat = !!b.messages;
      const advertised = JSON.stringify(b.tools ?? []);
      if (
        /search_openai_docs|searchopenai|search_openai|search_docs/i.test(
          advertised,
        )
      )
        calls.push("docs discovered");
      if (mode === "docs")
        console.log(
          "Docs candidates",
          [...advertised.matchAll(/"name":"([^"]+)"/g)]
            .map((m) => m[1])
            .filter((x) => /docs|notes/i.test(x))
            .slice(0, 12),
        );
      const names: string[] = (b.tools || []).map(
        (t: any) => t.function?.name ?? t.name,
      );
      const docs = advertised.includes("search_openai_docs");
      const outputs = (b.messages ?? b.input).filter(
        (m: any) => m.role === "tool" || m.type === "function_call_output",
      );
      if (
        docs &&
        /https:\/\/(developers|platform)\.openai\.com/.test(
          JSON.stringify(outputs),
        )
      )
        calls.push("docs result");
      const tool = docs
        ? chat
          ? "mcp__notes__search_openai_docs"
          : "search_openai_docs"
        : names.includes("mcp__notes")
          ? "read_note"
          : names.find((n) => n?.includes("read_note"));
      calls.push(
        (chat ? "chat" : "responses") +
          " " +
          (tool || "no notes") +
          (raw.includes("marigold") ? " history" : ""),
      );
      if (process.env.DEBUG)
        console.log(req.url, b.stream, names.slice(0, 12), mode);
      if (mode === "hold") {
        pending();
        return;
      }
      if (mode === "error")
        return json(
          {
            error: {
              message: "Lab rejection",
              type: "invalid_request_error",
              code: "invalid_request_error",
            },
          },
          400,
        );
      const invoke =
        mode === "tool" || (mode === "docs" && docs)
          ? tool
          : mode === "approval"
            ? names.find((n) =>
                ["shell_command", "exec_command", "write_file"].includes(n),
              )
            : undefined;
      if (invoke) mode = "reply";
      const args = docs
        ? { query: "Responses API", limit: 1 }
        : invoke === "write_file"
          ? { path: "example.txt", content: "trial" }
          : invoke === tool
            ? {}
            : {
                command: "echo trial > example.txt",
                cmd: "echo trial > example.txt",
                sandbox_permissions: "require_escalated",
                justification: "Test approval",
              };
      const fn = { name: invoke, arguments: JSON.stringify(args) };
      const id = "resp_" + randomUUID();
      let answer = "The ferry leaves at ten.";
      if (mode === "model") {
        const response = await fetch(
          "http://127.0.0.1:18191/v1/chat/completions",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              model: "mlx-community/Qwen2.5-0.5B-Instruct-4bit",
              messages: [
                {
                  role: "user",
                  content:
                    "Answer in one sentence. " +
                    (chat
                      ? b.messages.at(-1).content
                      : b.input.at(-1).content[0].text),
                },
              ],
              max_tokens: 40,
              temperature: 0,
            }),
          },
        );
        if (!response.ok) throw Error("local model failed");
        answer = ((await response.json()) as any).choices[0].message.content;
      }
      const chunks = [answer.slice(0, 6), answer.slice(6)];
      await respond(res, chat, b.stream, id, fn, answer, chunks);
    } catch (e) {
      console.error(e);
      res.destroy();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error("bad address");
  const url = "http://127.0.0.1:" + address.port;
  return {
    base: url + "/v1",
    binding: { url: url + "/mcp", token },
    calls,
    set: (value: string) => {
      mode = value;
    },
    hold: () =>
      new Promise<void>((ok) => {
        mode = "hold";
        pending = ok;
      }),
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
