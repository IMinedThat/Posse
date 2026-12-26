import { test, after } from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns/promises";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { readdirSync } from "node:fs";
import { isolate } from "./runtime-fixtures.ts";

const dir = isolate();
const { resolve4 } = dns,
  { request, get } = https;
after(() => {
  dns.resolve4 = resolve4;
  https.request = request;
  https.get = get;
  syncBuiltinESMExports();
});
const signal = new AbortController().signal;
test("MCP combines all data lines in each event", async () => {
  dns.resolve4 = (async () => ["93.184.216.34"]) as never;
  https.request = ((_options: unknown, done: (res: Readable) => void) =>
    Object.assign(new EventEmitter(), {
      end(body: string) {
        const { id, method } = JSON.parse(body);
        const result =
          method === "initialize"
            ? { protocolVersion: "2025-03-26" }
            : {
                tools: [
                  {
                    name: "sample",
                    annotations: { readOnlyHint: true },
                    inputSchema: { type: "object" },
                  },
                ],
              };
        const text = `: keepalive\r\n\r\nevent: message\r\ndata: {"id":${id},\r\ndata: "result":${JSON.stringify(result)}}\r\n\r\n`;
        done(
          Object.assign(Readable.from([text.slice(0, 20), text.slice(20)]), {
            statusCode: 200,
            headers: { "content-type": "text/event-stream" },
          }),
        );
      },
    })) as never;
  syncBuiltinESMExports();
  const { inspect } = await import("../controller/remote.ts");
  const remote = await inspect("https://example.com/mcp", signal);
  assert.deepEqual(
    remote.tools.map((t) => t.name),
    ["sample"],
  );
});
test("a malformed redirect rejects the update and removes the download directory", async () => {
  let escaped = false;
  https.get = ((_url: URL, _options: unknown, done: (res: object) => void) => {
    const req = new EventEmitter();
    queueMicrotask(() => {
      try {
        done({
          statusCode: 302,
          headers: { location: "https://[" },
          resume() {},
        });
      } catch (error) {
        escaped = true;
        req.emit("error", error);
      }
    });
    return req;
  }) as never;
  syncBuiltinESMExports();
  const { download } = await import("../controller/update.mjs");
  const meta = {
    product: "Posse",
    platform: "darwin-arm64",
    version: "0.1.0",
    build: 1,
    file: "https://example.com/Posse.dmg",
    size: 9,
    sha256: "a".repeat(64),
  };
  await assert.rejects(download(meta, dir, signal));
  assert.equal(escaped, false);
  assert.deepEqual(readdirSync(dir), []);
});
