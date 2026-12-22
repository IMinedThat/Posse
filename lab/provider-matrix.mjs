// Exercise real engine protocols with a process-local HTTP fixture. Never contact an account.
import { mkdtempSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { bridge } from "../controller/bridge.ts";
import { cli } from "../controller/cli.ts";
import { create } from "./adapter.ts";
const root = mkdtempSync(resolve(".lab/provider-matrix-"));
const original = globalThis.fetch;
try {
  for (const engine of ["codex", "hermes", "claude", "gemini", "opencode"]) {
    const home = root + "/" + engine;
    let handle;
    for (const [provider, endpoint, header, apiKey, body] of [
      [
        "api-key",
        "https://api.openai.com/v1/responses",
        "authorization",
        "sk-synthetic-openai",
        {
          status: "completed",
          output: [
            {
              type: "message",
              content: [{ type: "output_text", text: "Aster" }],
            },
          ],
        },
      ],
      [
        "anthropic",
        "https://api.anthropic.com/v1/messages",
        "x-api-key",
        "sk-ant-synthetic",
        { stop_reason: "end_turn", content: [{ type: "text", text: "Birch" }] },
      ],
      [
        "gemini",
        "https://generativelanguage.googleapis.com/v1beta/models/example:generateContent",
        "x-goog-api-key",
        "AIza" + "x".repeat(35),
        {
          candidates: [
            { finishReason: "STOP", content: { parts: [{ text: "Cedar" }] } },
          ],
        },
      ],
    ]) {
      let calls = 0,
        text = "";
      globalThis.fetch = async (url, opts) => {
        calls++;
        assert.equal(url, endpoint);
        assert.equal(opts.redirect, "error");
        assert.equal(
          new Headers(opts.headers).get(header),
          provider === "api-key" ? "Bearer " + apiKey : apiKey,
        );
        assert.ok(!opts.body.includes(apiKey));
        return Response.json(body);
      };
      const native = engine === "codex" || engine === "hermes";
      const p = await bridge(
        [
          { role: "system", content: "Be brief." },
          { role: "user", content: "Name a tree." },
        ],
        "",
        engine === "hermes" ? home : undefined,
        { apiKey, model: "example", provider },
        undefined,
        native ? undefined : (part) => (text += part),
      );
      const agent = native
        ? create(engine, home, p.base, undefined, (s) => {
            if (s.kind === "text" && p.started) text += s.value;
          })
        : cli(engine, home, p.base, () => {});
      try {
        handle = await agent.open(handle);
        await agent.send("Name a tree.");
        handle = agent.session?.() ?? handle;
        assert.ok(p.completed);
        assert.equal(calls, 1);
        assert.ok(
          text.includes(
            { "api-key": "Aster", anthropic: "Birch", gemini: "Cedar" }[
              provider
            ],
          ),
        );
        console.log(engine, provider, "fixture passed");
      } finally {
        p.close();
        await agent.close();
      }
    }
  }
} finally {
  globalThis.fetch = original;
  rmSync(root, { recursive: true, force: true });
}
