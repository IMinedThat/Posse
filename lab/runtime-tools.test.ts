import { test, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { Readable } from "node:stream";
import { isolate } from "./runtime-fixtures.ts";

const dir = isolate("../lab/adapter.ts");
const signal = new AbortController().signal;
const original = http.createServer;
let last: http.Server;
// Deliver the same body in separate buffers regardless of TCP packet boundaries.
http.createServer = ((handle: http.RequestListener) =>
  (last = original(async (req, res) => {
    const raw: Buffer[] = [];
    for await (const chunk of req) raw.push(chunk);
    const bytes = Buffer.concat(raw);
    const at = bytes.indexOf("🌙") + 2;
    const split = Readable.from([bytes.subarray(0, at), bytes.subarray(at)], {
      objectMode: false,
    });
    handle(
      Object.assign(split, {
        method: req.method,
        url: req.url,
        headers: req.headers,
      }) as http.IncomingMessage,
      res,
    );
  }))) as typeof original;
syncBuiltinESMExports();
after(() => {
  http.createServer = original;
  syncBuiltinESMExports();
});
const { nativeRead } = await import("../controller/native.ts");
const { serve } = await import("../controller/relay.ts");
const { requestFile } = await import("../controller/tool.ts");

const read = (root: string) =>
  nativeRead(root, "hermes", { clock: true }, signal, "sample", {});
test("a native tool result keeps a character split across request chunks", async () => {
  assert.equal((await read(dir)).result, "night 🌙");
});
test("the relay preserves tool arguments across request chunks", async (t) => {
  const relay = await serve(
    [
      {
        name: "sample",
        service: "test",
        parameters: {},
        description: "echo",
        about: () => ({ title: "Echo" }),
        run: async (args) => String(args.text),
      },
    ],
    signal,
  );
  t.after(() => relay.close());
  const response = await fetch(relay.url, {
    method: "POST",
    headers: { authorization: "Bearer " + relay.token },
    body: JSON.stringify({
      id: 1,
      method: "tools/call",
      params: { name: "sample", arguments: { text: "night 🌙" } },
    }),
  });
  assert.equal((await response.json()).result.content[0].text, "night 🌙");
});
for (const [name, run] of Object.entries({
  nativeRead: read,
  requestFile: (root: string) => requestFile("hermes", root, signal),
}))
  test(name + " closes its listener when creating a home fails", async (t) => {
    t.after(() => {
      last.close();
    });
    await assert.rejects(run(dir + "/missing"), { code: "ENOENT" });
    assert.equal(last.listening, false);
  });
