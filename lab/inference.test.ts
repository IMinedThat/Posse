import { test } from "node:test";
import assert from "node:assert/strict";
import { generate, type Usage } from "../controller/inference.ts";
import type { ReplyError } from "../controller/endings.ts";
test("Responses request pins model and endpoint and returns measured usage", async (t) => {
  const input = [{ role: "user", content: "test" }],
    source = { apiKey: "synthetic", model: "test-model" };
  const readings: Usage[] = [];
  const call = t.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      assert.equal(url, "https://api.openai.com/v1/responses");
      assert.equal(options.redirect, "error");
      assert.equal(
        new Headers(options.headers).get("authorization"),
        "Bearer synthetic",
      );
      assert.deepEqual(JSON.parse(String(options.body)), {
        input,
        model: source.model,
        store: false,
        max_output_tokens: 2048,
        tools: [],
      });
      return Response.json({
        status: "completed",
        output: [
          {
            type: "message",
            content: [{ type: "output_text", text: "answer" }],
          },
        ],
        usage: {
          input_tokens: 15,
          output_tokens: 8,
          input_tokens_details: { cached_tokens: 3 },
        },
      });
    },
  );
  assert.deepEqual(
    await collect(
      generate(
        input,
        "",
        new AbortController().signal,
        (u) => readings.push(u),
        source,
      ),
    ),
    ["answer"],
  );
  assert.deepEqual(readings, [{ input: 15, output: 8, cached: 3 }]);
  assert.equal(call.mock.callCount(), 1);
});
test("provider failures are neither retried nor echoed, and say why", async (t) => {
  let status = 0;
  const call = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("private response", { status }),
  );
  const providers = [
    ["api-key", "synthetic"],
    ["anthropic", "sk-ant-test"],
    ["gemini", "AIza" + "a".repeat(35)],
  ] as const;
  let asked = 0;
  for (const [code, reason] of [
    [401, "signin"],
    [403, "signin"],
    [404, "model"],
    [402, "limit"],
    [429, "limit"],
    [500, "busy"],
    [529, "busy"],
    [400, "unknown"],
  ] as const)
    for (const [provider, apiKey] of providers) {
      status = code;
      await assert.rejects(
        collect(
          generate(
            [{ role: "system", content: "" }],
            "",
            new AbortController().signal,
            () => {},
            { model: "test", apiKey, provider },
          ),
        ),
        (e: ReplyError) => {
          assert.equal(e.reason, reason, provider + " " + code);
          assert.doesNotMatch(e.message, /private/);
          return true;
        },
      );
      assert.equal(call.mock.callCount(), ++asked);
    }
});
async function collect(stream: AsyncIterable<string>) {
  const data = [];
  for await (const chunk of stream) data.push(chunk);
  return data;
}
import { estimate } from "../controller/inference.ts";
test("user rates apply per million, unknown pricing stays unknown", () => {
  const usage = { input: 100, output: 25, cached: 40 },
    rates = { input_rate: "2", output_rate: "4" };
  assert.equal(estimate("none", usage, rates), 0);
  assert.equal(estimate("chatgpt", usage, rates), null);
  assert.equal(estimate("api-key", usage, rates), 0.0003);
  assert.equal(
    estimate("api-key", usage, { ...rates, input_rate: null }),
    null,
  );
});
import { discover } from "../controller/providers.ts";
test("catalogs stay on the selected provider and discard malformed model IDs", async (t) => {
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async (url: string, init: RequestInit) => {
      const anthropic = url === "https://api.anthropic.com/v1/models";
      if (!anthropic) assert.equal(url, "https://api.openai.com/v1/models");
      const h = new Headers(init.headers);
      assert.equal(h.get("x-api-key"), anthropic ? "sk-ant-test" : null);
      assert.equal(h.get("authorization"), anthropic ? null : "Bearer sk-test");
      assert.equal(init.redirect, "error");
      return Response.json({
        data: [
          { id: "b" },
          { id: "bad name" },
          { id: "a", ...(anthropic && { display_name: "Model A" }) },
          { id: "a" },
          // It can't chat, so it isn't offered.
          ...(anthropic ? [] : [{ id: "text-embedding-3-small" }]),
        ],
      });
    },
  );
  assert.deepEqual(await discover("api-key", "sk-test"), [
    { id: "a" },
    { id: "b" },
  ]);
  assert.deepEqual(await discover("anthropic", "sk-ant-test"), [
    { id: "a", name: "Model A" },
    { id: "b" },
  ]);
  await assert.rejects(discover("api-key", "sk-ant-test"));
  await assert.rejects(discover("anthropic", "sk-test"));
  assert.equal(mock.mock.callCount(), 2);
});
test("Anthropic Messages separates instructions and counts cached input", async (t) => {
  const messages = [
    { role: "system", content: "instructions" },
    { role: "user", content: "question" },
  ];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "https://api.anthropic.com/v1/messages");
    assert.equal(init.redirect, "error");
    const h = new Headers(init.headers);
    assert.equal(h.get("x-api-key"), "sk-ant-test");
    assert.equal(h.get("authorization"), null);
    assert.equal(h.get("anthropic-version"), "2023-06-01");
    assert.deepEqual(JSON.parse(String(init.body)), {
      system: "instructions",
      model: "m",
      max_tokens: 2048,
      messages: messages.slice(1),
    });
    return Response.json({
      stop_reason: "end_turn",
      content: [{ type: "text", text: "answer" }],
      usage: { input_tokens: 4, cache_read_input_tokens: 2, output_tokens: 1 },
    });
  });
  const usage: Usage[] = [];
  assert.deepEqual(
    await collect(
      generate(
        messages,
        "",
        new AbortController().signal,
        (u) => usage.push(u),
        { provider: "anthropic", apiKey: "sk-ant-test", model: "m" },
      ),
    ),
    ["answer"],
  );
  assert.deepEqual(usage, [{ input: 6, cached: 2, output: 1 }]);
  assert.equal(
    estimate("anthropic", usage[0], { input_rate: "1", output_rate: "2" }),
    0.000008,
  );
});
test("Gemini sends only its scoped key, skips thought parts and meters usage", async (t) => {
  const apiKey = "AIza" + "a".repeat(35);
  const { discover, headers } = await import("../controller/providers.ts");
  assert.throws(() => headers("api-key", apiKey));
  assert.throws(() => headers("gemini", "sk-wrong-provider"));
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      assert.equal(new Headers(options.headers).get("x-goog-api-key"), apiKey);
      assert.equal(options.redirect, "error");
      if (url.endsWith("/models"))
        return Response.json({
          models: [
            {
              name: "models/example",
              supportedGenerationMethods: ["generateContent"],
            },
            { name: "models/other", supportedGenerationMethods: [] },
          ],
        });
      assert.equal(
        url,
        "https://generativelanguage.googleapis.com/v1beta/models/example:generateContent",
      );
      assert.equal(JSON.parse(String(options.body)).contents[1].role, "model");
      return Response.json({
        candidates: [
          {
            finishReason: "STOP",
            content: {
              parts: [{ text: "private", thought: true }, { text: "ok" }],
            },
          },
        ],
        usageMetadata: {
          promptTokenCount: 2,
          candidatesTokenCount: 1,
          thoughtsTokenCount: 4,
        },
      });
    },
  );
  assert.deepEqual(await discover("gemini", apiKey), [{ id: "example" }]);
  const readings: Usage[] = [];
  let answer = "";
  for await (const chunk of generate(
    ["system", "user", "assistant", "user"].map((role) => ({
      role,
      content: "sample",
    })),
    "",
    new AbortController().signal,
    (u) => readings.push(u),
    { provider: "gemini", model: "example", apiKey },
  ))
    answer += chunk;
  assert.equal(answer, "ok");
  assert.deepEqual(readings, [{ input: 2, output: 5, cached: 0 }]);
});

test("model discovery follows only provider cursors and shares a deadline across pages", async (t) => {
  const { discover } = await import("../controller/providers.ts");
  const token = "opaque/+?&x=3";
  const signals = new Map<string, AbortSignal | null | undefined>();
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async (address: string, options: RequestInit) => {
      const url = new URL(address);
      const gemini = url.hostname === "generativelanguage.googleapis.com";
      assert.equal(
        url.origin + url.pathname,
        gemini
          ? "https://generativelanguage.googleapis.com/v1beta/models"
          : "https://api.anthropic.com/v1/models",
      );
      assert.equal(options.redirect, "error");
      const page = !!url.search;
      if (page) {
        assert.deepEqual(
          [...url.searchParams],
          [[gemini ? "pageToken" : "after_id", token]],
        );
        assert.equal(options.signal, signals.get(url.origin));
      } else signals.set(url.origin, options.signal);
      if (gemini)
        return Response.json(
          page
            ? {
                models: [
                  {
                    name: "models/chat",
                    supportedGenerationMethods: ["generateContent"],
                  },
                  null,
                  {
                    name: "models/ignored",
                    supportedGenerationMethods: "generateContent",
                  },
                ],
              }
            : {
                models: [
                  {
                    name: "models/embed",
                    supportedGenerationMethods: ["embedContent"],
                  },
                ],
                nextPageToken: token,
              },
        );
      return Response.json(
        page
          ? { data: [{ id: "first" }, { id: "second" }], has_more: false }
          : { data: [{ id: "second" }], has_more: true, last_id: token },
      );
    },
  );
  assert.deepEqual(await discover("gemini", "AIza" + "a".repeat(35)), [
    { id: "chat" },
  ]);
  assert.deepEqual(await discover("anthropic", "sk-ant-test"), [
    { id: "first" },
    { id: "second" },
  ]);
  assert.equal(mock.mock.callCount(), 4);
});
test("catalog errors expose only a reason and stop on repeated cursors", async (t) => {
  const { discover, CatalogError } = await import("../controller/providers.ts");
  let status = 200;
  const mock = t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      status === 200
        ? { data: [{ id: "first" }], has_more: true, last_id: "again" }
        : { error: "private response text" },
      { status },
    ),
  );
  const request = () => discover("anthropic", "sk-ant-test");
  await assert.rejects(request(), { reason: "unavailable" });
  assert.equal(mock.mock.callCount(), 2);
  for (const [code, reason] of [
    [401, "access"],
    [403, "access"],
    [429, "limited"],
    [503, "unavailable"],
  ] as const) {
    status = code;
    await assert.rejects(
      request(),
      (e) =>
        e instanceof CatalogError &&
        e.reason === reason &&
        !String(e).includes("private response"),
    );
  }
});

test("chat endpoints keep keys separate, reject redirects and return measured replies", async (t) => {
  const secret = "a".repeat(36);
  for (const [provider, base, apiKey, model] of [
    ["grok", "https://api.x.ai/v1", "xai-" + secret, "grok-example"],
    ["zen", "https://opencode.ai/zen/v1", "sk-" + secret, "sample"],
    [
      "openrouter",
      "https://openrouter.ai/api/v1",
      "sk-or-v1-" + secret,
      "sample/chat:free",
    ],
    ["ollama", "http://127.0.0.1:11434/v1", "", "sample:7b"],
    ["compatible", "http://127.0.0.1:1234/v1", "", "example/chat"],
  ] as const) {
    let reject = false;
    const mock = t.mock.method(
      globalThis,
      "fetch",
      async (url: string, init: RequestInit) => {
        assert.equal(init.redirect, "error");
        assert.deepEqual(
          new Headers(init.headers).get("authorization"),
          apiKey ? "Bearer " + apiKey : null,
        );
        if (url === base + "/models")
          return Response.json({
            data: [
              { id: model },
              { id: "bad name" },
              { id: "http://other.invalid" },
            ],
          });
        assert.equal(url, base + "/chat/completions");
        assert.equal(init.method, "POST");
        const body = JSON.parse(String(init.body));
        assert.equal(body.model, model);
        assert.deepEqual(body.messages, [{ role: "user", content: "hello" }]);
        if (reject) return new Response("private response", { status: 403 });
        return Response.json({
          choices: [{ message: { content: "reply" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 21, completion_tokens: 3 },
        });
      },
    );
    assert.deepEqual(await discover(provider, apiKey), [{ id: model }]);
    const usage: Usage[] = [];
    const ask = () =>
      collect(
        generate(
          [{ role: "user", content: "hello" }],
          "",
          new AbortController().signal,
          (u) => usage.push(u),
          { provider, model, apiKey },
        ),
      );
    assert.deepEqual(await ask(), ["reply"]);
    assert.deepEqual(usage, [
      { input: 21, output: 3, cached: 0, truncated: false },
    ]);
    reject = true;
    await assert.rejects(ask(), (e) => !String(e).includes("private response"));
    assert.equal(mock.mock.callCount(), 3);
    mock.mock.restore();
  }
});
test("no key can be forwarded to a loopback model or a different known key family", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", () => {
    throw Error("unexpected network");
  });
  for (const provider of [
    "ollama",
    "compatible",
    "grok",
    "zen",
    "api-key",
  ] as const)
    await assert.rejects(discover(provider, "sk-or-v1-" + "x".repeat(40)));
  assert.equal(mock.mock.callCount(), 0);
});
