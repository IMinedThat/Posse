import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { create, type Engine } from "../lab/adapter.ts";
import { respond } from "../lab/protocol.ts";

// A typed /file instruction selects a fixed tool. No model output, path or
// permission supplied by the engine can authorize the actual write.
export async function requestFile(
  engine: Engine,
  root: string,
  signal: AbortSignal,
) {
  const token = randomUUID(),
    route = "/" + randomUUID();
  let called = false,
    requested = false,
    finished = false;
  const server = createServer(async (req, res) => {
    const reject = () => res.writeHead(403).end();
    try {
      if (req.method !== "POST" || signal.aborted) return void reject();
      let raw = "";
      for await (const part of req) {
        raw += part;
        if (raw.length > 2000000) return void reject();
      }
      const b = JSON.parse(raw);
      if (req.url === route + "/mcp") {
        if (req.headers.authorization !== "Bearer " + token)
          return void reject();
        const { id, method, params } = b;
        if (id == null) return void res.writeHead(202).end();
        let result;
        if (method === "initialize")
          result = {
            protocolVersion: params.protocolVersion,
            serverInfo: { name: "Library", version: "1" },
            capabilities: { tools: {} },
          };
        else if (method === "tools/list")
          result = {
            tools: [
              {
                name: "request_file",
                description:
                  "Ask the owner to review a staged Library file. Does not write.",
                inputSchema: {
                  type: "object",
                  properties: {},
                  additionalProperties: false,
                },
                annotations: { readOnlyHint: true },
              },
            ],
          };
        else if (method === "tools/call") {
          if (
            !requested ||
            called ||
            params.name !== "request_file" ||
            Object.keys(params.arguments ?? {}).length
          )
            return void reject();
          called = true;
          result = {
            content: [{ type: "text", text: "File review requested." }],
          };
        } else result = {};
        return void res
          .writeHead(200, { "content-type": "application/json" })
          .end(JSON.stringify({ jsonrpc: "2.0", id, result }));
      }
      const chat = engine === "hermes";
      if (
        req.url !== route + (chat ? "/v1/chat/completions" : "/v1/responses") ||
        finished
      )
        return void reject();
      const names: string[] = (b.tools ?? []).map(
        (t: any) => t.function?.name ?? t.name,
      );
      const name = names.includes("mcp__notes")
        ? "request_file"
        : names.find(
            (n) => n === "mcp__notes__request_file" || n === "request_file",
          );
      const answer = "Review requested.";
      if (!requested) {
        if (!name) return void reject();
        requested = true;
        await respond(
          res,
          chat,
          b.stream,
          "resp_" + randomUUID(),
          { name, arguments: "{}" },
          "",
          [],
        );
      } else {
        if (!called || !raw.includes("File review requested."))
          return void reject();
        finished = true;
        await respond(
          res,
          chat,
          b.stream,
          "resp_" + randomUUID(),
          { arguments: "{}" },
          answer,
          [answer],
        );
      }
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
    const base = "http://127.0.0.1:" + addr.port + route;
    let done = false;
    const agent = create(
      engine,
      home,
      base + "/v1",
      { url: base + "/mcp", token },
      (s) => {
        if (s.kind === "done") done = true;
      },
    );
    const abort = () => void agent.close().catch(() => {});
    signal.addEventListener("abort", abort, { once: true });
    try {
      signal.throwIfAborted();
      await agent.open();
      signal.throwIfAborted();
      await agent.send("Request owner review of the staged Library file.");
      if (!finished || !done) throw Error("Library request did not complete");
    } finally {
      signal.removeEventListener("abort", abort);
      await agent.close();
    }
  } finally {
    server.close();
    server.closeAllConnections();
    if (home) rmSync(home, { force: true, recursive: true });
  }
}
