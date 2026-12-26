import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  createHash,
  generateKeyPairSync,
  randomUUID,
  sign,
  type KeyObject,
} from "node:crypto";
import { getEventListeners } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import type { Extras } from "../controller/inference.ts";
import { ended } from "../controller/endings.ts";

// Everything goes to a stand-in, so no account is touched and no plan is used.
const dir = mkdtempSync(tmpdir() + "/chatgpt-");
process.env.PERSONAL_AI_DATA = dir;
process.env.TEST_WORKSPACE = "1";
process.env.TEST_RUN = randomUUID();
const real = globalThis.fetch;
after(() => {
  globalThis.fetch = real;
  rmSync(dir, { recursive: true, force: true });
});
const keys = generateKeyPairSync("rsa", { modulusLength: 2048 }),
  other = generateKeyPairSync("rsa", { modulusLength: 2048 });
const token = (claims: object, key: KeyObject = keys.privateKey) => {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const text = part({ alg: "RS256", kid: "k" }) + "." + part(claims);
  return (
    text + "." + sign("sha256", Buffer.from(text), key).toString("base64url")
  );
};
const plan = "chatgpt.tokens.use.direct";
const seen: { path: string; body: any; pass: string | null }[] = [];
let identity: (nonce: string) => string,
  scope = "openid " + plan,
  nonce = "",
  count = 0,
  refresh: () => Response | undefined = () => undefined,
  answer: () => Response = () => new Response("", { status: 500 }),
  // What ends the latest request early.
  line: AbortSignal | null | undefined;
const json = (body: object, status = 200) =>
  new Response(JSON.stringify(body), { status });
const stream = (...events: object[]) =>
  new Response(
    events.map((e) => "event: x\ndata: " + JSON.stringify(e) + "\n\n").join(""),
  );
globalThis.fetch = (async (input: string, init: RequestInit = {}) => {
  const url = new URL(input);
  const raw = init.body;
  const body =
    raw instanceof URLSearchParams
      ? Object.fromEntries(raw)
      : raw && JSON.parse(String(raw));
  const pass = new Headers(init.headers).get("authorization");
  line = init.signal;
  seen.push({ path: url.pathname, body, pass });
  if (url.origin === "https://auth.openai.com") {
    assert.equal(pass, null);
    if (url.pathname === "/.well-known/jwks.json")
      return json({
        keys: [{ ...keys.publicKey.export({ format: "jwk" }), kid: "k" }],
      });
    if (url.pathname === "/.well-known/openid-configuration")
      return json({ revocation_endpoint: "https://auth.openai.com/revoke" });
    if (url.pathname === "/revoke") return new Response("");
    assert.equal(url.pathname, "/api/accounts/oauth/token");
    assert.equal(body.resource, "https://api.openai.com/v1");
    if (body.grant_type === "refresh_token") {
      const refused = refresh();
      if (refused) return refused;
    }
    count++;
    return json({
      access_token: "access-" + count,
      refresh_token: "refresh-" + count,
      id_token: identity(nonce),
      token_type: "Bearer",
      expires_in: 3600,
      scope,
    });
  }
  assert.equal(url.origin, "https://api.openai.com");
  if (url.pathname === "/v1/models")
    return json({
      models: [
        {
          slug: "gpt-6.2-sol",
          visibility: "list",
          display_name: "GPT-6.2 Sol",
          description: "Everyday work",
          default_reasoning_level: "medium",
          supported_reasoning_levels: [
            { effort: "low" },
            { effort: "medium" },
            { effort: "not valid!" },
          ],
          available_access_programs: { cyber: ["standard", "daybreak_blue"] },
        },
        { slug: "hidden", visibility: "none" },
        {
          slug: "gpt-5.5",
          visibility: "list",
          available_access_programs: { cyber: ["standard"] },
        },
      ],
    });
  return answer();
}) as typeof fetch;

const login = await import("../controller/chatgpt-login.ts");
const { chatgptCancel, chatgptModels, chatgptSignin, chatgptTurn } =
  await import("../controller/chatgpt.ts");
const claims = (over: object = {}) => ({
  iss: "https://auth.openai.com",
  aud: "oaiapp_1",
  sub: "person",
  nonce,
  iat: Date.now() / 1000,
  exp: Date.now() / 1000 + 600,
  ...over,
});
identity = () => token(claims());
const begin = async () => {
  const url = new URL(await login.beginLogin("http://127.0.0.1:4317"));
  nonce = url.searchParams.get("nonce")!;
  return url.searchParams;
};
const back = (asked: URLSearchParams, extra: Record<string, string> = {}) =>
  login.finishLogin(
    new URLSearchParams({
      state: asked.get("state")!,
      code: "code",
      client_id: "oaiapp_1",
      ...extra,
    }),
  );

test("Continue with ChatGPT only accepts a genuine sign-in", async () => {
  // Test workspaces never open the real page.
  assert.equal(await chatgptSignin("http://127.0.0.1:4317"), 400);
  const asked = await begin();
  assert.equal(asked.get("client_id"), "dynamic_agent_client");
  assert.equal(asked.get("agent_name_hint"), "Posse");
  assert.match(asked.get("ext_agent_host_id")!, /^urn:uuid:[0-9a-f-]{36}$/);
  assert.equal(
    asked.get("redirect_uri"),
    "http://127.0.0.1:4317/auth/callback",
  );
  assert.ok(asked.get("scope")!.split(" ").includes(plan));
  assert.ok((await login.loginState()).signing);
  assert.equal(await back(asked, { state: "forged" }), false);
  assert.ok((await login.loginState()).signing, "a stranger can't end it");
  for (const wrong of [
    () => token(claims(), other.privateKey),
    () => token(claims({ nonce: "old" })),
    () => token(claims({ aud: "someone-else" })),
    () => token(claims({ iss: "https://example.com" })),
    () => token(claims({ exp: 1 })),
    () => "nonsense",
  ]) {
    const again = await begin();
    identity = wrong;
    assert.equal(await back(again), false);
    assert.equal((await login.loginState()).direct, false);
    assert.match((await login.loginState()).trouble, /didn’t finish/);
  }
  identity = () => token(claims());
  const cancelled = await begin();
  assert.equal(await back(cancelled, { error: "access_denied" }), false);
  assert.match((await login.loginState()).trouble, /cancelled/);
  // Changing your mind in Posse is not a problem to report, and the page that
  // is still open can't sign in any more.
  const left = await begin();
  assert.equal(chatgptCancel(), 200);
  const quiet = { direct: false, signing: false, trouble: "" };
  assert.deepEqual(await login.loginState(), quiet);
  assert.equal(await back(left), false);
  assert.deepEqual(await login.loginState(), quiet);
  assert.equal(chatgptCancel(), 200, "twice does no harm");

  // Signing in without sharing the plan isn't enough to send anything.
  scope = "openid";
  assert.equal(await back(await begin()), false);
  assert.match((await login.loginState()).trouble, /didn’t let Posse use/);
  await assert.rejects(login.accessToken(), /signed out/);
  scope = "openid " + plan;
  const second = await begin();
  assert.equal(second.get("client_id"), "oaiapp_1");
  assert.equal(second.get("agent_name_hint"), null);
  assert.equal(second.get("prompt"), "consent");
  assert.equal(await back(second), true);
  const sent = seen.findLast((x) => x.body?.code)!.body;
  assert.equal(
    createHash("sha256").update(sent.code_verifier).digest("base64url"),
    second.get("code_challenge"),
  );
  assert.equal(await back(second), false, "a page works once");
  assert.deepEqual(await login.loginState(), {
    direct: true,
    signing: false,
    trouble: "",
  });
});

const turn = async (extras: Extras = {}) => {
  const parts: string[] = [];
  const usage = await chatgptTurn(
    "gpt-6.2-sol",
    [
      { role: "system", content: "You are Chief." },
      { role: "user", content: "One" },
      { role: "assistant", content: "Two" },
      { role: "user", content: "Three" },
    ],
    new AbortController().signal,
    (part) => parts.push(part),
    extras,
  );
  return { parts, usage };
};
const delta = (id: string, text: string) => ({
  type: "response.output_text.delta",
  item_id: id,
  delta: text,
});
const frame = (event: object) => "data: " + JSON.stringify(event) + "\n\n";
const done = {
  type: "response.completed",
  response: {
    usage: {
      input_tokens: 9,
      output_tokens: 2,
      input_tokens_details: { cached_tokens: 4 },
    },
  },
};

test("only adjacent text from the same item and content part shares a write", async () => {
  const writes: string[] = [];
  answer = () =>
    stream(
      delta("a", "One"),
      delta("a", " "),
      delta("a", "🌿"),
      delta("b", "Two"),
      delta("b", "\n"),
      delta("b", "  "),
      delta("c", "Three"),
      {
        type: "response.output_item.added",
        item: { type: "web_search_call", id: "w" },
      },
      delta("c", "Four"),
      { type: "response.reasoning_text.delta", delta: "hidden" },
      delta("c", "Five"),
      { ...delta("c", "Six"), content_index: 1 },
      { type: "response.refusal.delta", item_id: "c", delta: "No" },
      delta("c", "Seven"),
      done,
      delta("c", "Too late"),
    );
  await chatgptTurn(
    "gpt-6.2-sol",
    [],
    new AbortController().signal,
    (part) => writes.push(part),
    { look: () => writes.push("search") },
  );
  assert.deepEqual(writes, [
    "One 🌿",
    "\n\nTwo\n  ",
    "Three",
    "search",
    "Four",
    "Five",
    "Six",
    "No",
    "Seven",
  ]);
});

test("a burst stays bounded and malformed data never joins its neighbors", async () => {
  const large = "x".repeat(1024);
  answer = () =>
    stream(
      delta("a", large),
      delta("a", large),
      delta("a", "!"),
      delta("a", "\0"),
      delta("a", "ok"),
      delta("a", "\ud800"),
      delta("a", "\udc00"),
      done,
    );
  assert.deepEqual((await turn()).parts, [
    large + large,
    "!",
    "\0",
    "ok",
    "\ud800",
    "\udc00",
  ]);
  answer = () =>
    new Response(
      frame(delta("a", "yes")) +
        "data: {\n\n" +
        frame(delta("a", "!")) +
        frame(done),
    );
  assert.deepEqual((await turn()).parts, ["yes", "!"]);
});

test("complete lines arrive before another read, even across a split UTF-8 character", async () => {
  const bytes = Buffer.from(
    [delta("a", "A"), delta("a", " "), delta("a", "🌿"), delta("a", "B"), done]
      .map(frame)
      .join(""),
  );
  const cut = bytes.indexOf("🌿") + 2;
  let source: ReadableStreamDefaultController<Uint8Array>;
  answer = () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(c) {
          source = c;
          c.enqueue(bytes.subarray(0, cut));
        },
      }),
    );
  const writes: string[] = [];
  await chatgptTurn("gpt-6.2-sol", [], new AbortController().signal, (part) => {
    writes.push(part);
    if (writes.length === 1) {
      source.enqueue(bytes.subarray(cut));
      source.close();
    }
  });
  assert.deepEqual(writes, ["A ", "🌿B"]);
});

test("a failed stream keeps text in order and never executes a pending call", async () => {
  const call = {
    type: "function_call",
    name: "check",
    call_id: "c",
    arguments: "{}",
  };
  for (const [failure, reason] of [
    [{ type: "response.incomplete" }, "unknown"],
    [
      {
        type: "response.failed",
        response: { error: { code: "rate_limit_exceeded" } },
      },
      "limit",
    ],
    [{ type: "error", error: { code: "server_error" } }, "busy"],
  ] as const) {
    answer = () =>
      stream(
        delta("a", "First"),
        delta("a", "."),
        { type: "response.output_item.added", item: call },
        delta("a", " Then"),
        delta("a", " this"),
        { type: "response.output_item.done", item: call },
        delta("a", " so"),
        delta("a", " far."),
        failure,
        delta("a", "late"),
        done,
      );
    const writes: string[] = [];
    let calls = 0;
    await assert.rejects(
      chatgptTurn(
        "gpt-6.2-sol",
        [],
        new AbortController().signal,
        (part) => writes.push(part),
        {
          doing: () => writes.push("checking"),
          tools: [
            {
              name: "check",
              service: "",
              description: "",
              parameters: {},
              about: () => ({ title: "Check" }),
              run: async () => String(++calls),
            },
          ],
        },
      ),
      (error) => ended(error).reason === reason,
    );
    assert.deepEqual(writes, ["First.", "checking", " Then this", " so far."]);
    assert.equal(calls, 0);
  }
});

test("stopping before or at the first write discards the rest of the same read", async () => {
  for (const before of [false, true]) {
    const stop = new AbortController();
    const writes: string[] = [];
    answer = () => {
      if (before) stop.abort();
      return stream(
        delta("a", "Start"),
        delta("a", "."),
        {
          type: "response.output_item.added",
          item: { type: "web_search_call", id: "w" },
        },
        delta("a", "late"),
        done,
      );
    };
    await assert.rejects(
      chatgptTurn(
        "gpt-6.2-sol",
        [],
        stop.signal,
        (part) => {
          writes.push(part);
          stop.abort();
        },
        { look: () => writes.push("search") },
      ),
      { name: "AbortError" },
    );
    assert.deepEqual(writes, before ? [] : ["Start."]);
  }
});

test(
  "stop and timeout interrupt idle reads even if the plan never answers",
  { timeout: 2000 },
  async (t) => {
    const timeout = new AbortController();
    t.mock.method(AbortSignal, "timeout", () => timeout.signal);
    const cancel = t.mock.method(
      ReadableStreamDefaultReader.prototype,
      "cancel",
    );
    for (const partial of [false, true]) {
      const stop = new AbortController();
      const writes: string[] = [];
      // With no read-ahead, pull runs only once a read is pending.
      const body = new ReadableStream<Uint8Array>(
        {
          start(c) {
            if (partial) c.enqueue(Buffer.from(frame(delta("a", "Hi"))));
          },
          pull() {
            if (partial)
              timeout.abort(new DOMException("Late", "TimeoutError"));
            else stop.abort();
          },
          cancel() {
            if (partial) return Promise.reject(Error("Already gone"));
            return new Promise<void>(() => {});
          },
        },
        { highWaterMark: 0 },
      );
      answer = () => new Response(body);
      await assert.rejects(
        chatgptTurn("gpt-6.2-sol", [], stop.signal, (part) =>
          writes.push(part),
        ),
        (error) => error === (partial ? timeout : stop).signal.reason,
      );
      assert.deepEqual(writes, partial ? ["Hi"] : []);
      assert.equal(cancel.mock.callCount(), 1);
      cancel.mock.resetCalls();
      assert.equal(body.locked, false);
      assert.equal(getEventListeners(line!, "abort").length, 0);
    }
  },
);

test(
  "a completed reply releases the stream without waiting for the plan to close",
  { timeout: 2000 },
  async () => {
    let cancelled = 0;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(Buffer.from(frame(delta("a", "Hi")) + frame(done)));
      },
      cancel() {
        cancelled++;
        return new Promise<void>(() => {});
      },
    });
    answer = () => new Response(body);
    assert.deepEqual((await turn()).parts, ["Hi"]);
    assert.equal(cancelled, 1);
    assert.equal(body.locked, false);
    assert.equal(getEventListeners(line!, "abort").length, 0);
  },
);

test("replies stream from the plan, and its limits are explained", async () => {
  assert.deepEqual(await chatgptModels(), [
    {
      id: "gpt-6.2-sol",
      name: "GPT-6.2 Sol",
      about: "Everyday work",
      efforts: ["low", "medium"],
      usual: "medium",
      cyber: ["standard", "daybreak_blue"],
    },
    { id: "gpt-5.5" },
  ]);
  answer = () =>
    stream(
      {
        type: "response.output_item.added",
        item: { id: "a", phase: "commentary" },
      },
      delta("a", "Let me think."),
      delta("b", "Hél"),
      delta("b", "lo"),
      done,
    );
  assert.deepEqual(await turn(), {
    parts: ["Héllo"],
    usage: { input: 9, output: 2, cached: 4 },
  });
  assert.deepEqual(seen.at(-1)!.body, {
    model: "gpt-6.2-sol",
    instructions: "You are Chief.",
    input: [
      { role: "user", content: "One" },
      { role: "assistant", content: "Two" },
      { role: "user", content: "Three" },
    ],
    store: false,
    stream: true,
  });
  answer = () => stream(delta("b", "Hel"));
  await assert.rejects(turn(), /stopped before finishing/);
  const fails = (code: string, status: number, param?: string) => () =>
    json({ error: { code, param } }, status);
  for (const [reply, said, reason] of [
    [
      fails("subscription_sharing_usage_limit_exceeded", 429),
      /reached a limit/,
      "limit",
    ],
    [
      fails("subscription_sharing_user_not_eligible", 403),
      /doesn’t let this/,
      "signin",
    ],
    [
      fails("subscription_sharing_unsupported_capability", 400, "model"),
      /doesn’t offer this model/,
      "model",
    ],
    [() => json({ detail: "x" }, 503), /isn’t answering right now/, "busy"],
    [() => json({ detail: "x" }, 502), /isn’t answering right now/, "busy"],
    [
      () =>
        stream({
          type: "response.failed",
          response: { error: { code: "server_error" } },
        }),
      /isn’t answering right now/,
      "busy",
    ],
    // Nothing answered, or the line went dead halfway.
    [
      () => {
        throw Object.assign(new TypeError("fetch failed"), { cause: "x" });
      },
      /AI service isn’t answering/,
      "busy",
    ],
    [
      () => json({ error: { code: "odd" } }, 400),
      /couldn’t tell why/,
      "unknown",
    ],
    [
      () =>
        stream({
          type: "response.failed",
          response: {
            error: { code: "subscription_sharing_usage_limit_exceeded" },
          },
        }),
      /reached a limit/,
      "limit",
    ],
  ] as [() => Response, RegExp, string][]) {
    answer = reply;
    const why = await turn().then(
      () => assert.fail("it answered"),
      (e) => ended(e),
    );
    assert.match(why.message, said);
    assert.equal(why.reason, reason);
  }
});

test("a reply that takes too long says so, also while it uses a tool", async (t) => {
  // Keeps the check going. A limit alone doesn't.
  const awake = setInterval(() => {}, 50);
  t.after(() => clearInterval(awake));
  const why = (extras: Extras) =>
    turn({ within: 60, ...extras }).then(
      () => assert.fail("it answered"),
      (e) => ended(e).reason,
    );
  // Resolves only by failing with whatever ended the reply.
  const over = (signal: AbortSignal) =>
    new Promise<never>((_, no) =>
      signal.addEventListener("abort", () => no(signal.reason)),
    );
  // The answer stops coming halfway.
  answer = () => {
    const signal = line!;
    return new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode(frame(delta("b", "Hel"))));
          over(signal).catch((e) => c.error(e));
        },
      }),
    );
  };
  assert.equal(await why({}), "time");
  // A tool waits for somebody, and stops waiting with the reply.
  answer = () =>
    stream(
      {
        type: "response.output_item.done",
        item: { type: "function_call", name: "ask", call_id: "c" },
      },
      done,
    );
  let asked = 0;
  const tools = [
    {
      name: "ask",
      service: "",
      about: () => ({ title: "Wait" }),
      description: "",
      parameters: {},
      run: (_: unknown, signal: AbortSignal) => (asked++, over(signal)),
    },
  ];
  assert.equal(await why({ tools }), "time");
  assert.equal(asked, 1);
});

test("a reply can search, look things up and do without", async () => {
  const doing: string[] = [];
  const asked: object[] = [];
  const extras: Extras = {
    web: true,
    doing: (what) => doing.push(what),
    tools: [
      {
        name: "notes_find",
        service: "Notes",
        about: () => ({ title: "Find notes" }),
        description: "Finds notes",
        parameters: { type: "object", properties: {} },
        run: async (args) => {
          asked.push(args);
          if (args.query === "bad") throw Error("private detail");
          return "Milk";
        },
      },
    ],
  };
  const call = (id: string, name: string, args: string) => ({
    type: "function_call",
    id,
    call_id: "call-" + id,
    namespace: "posse",
    name,
    arguments: args,
  });
  const requests = () =>
    seen.filter((x) => x.path === "/v1/responses").map((x) => x.body);
  let from = requests().length;
  const thought = { type: "reasoning", encrypted_content: "sealed" };
  const calls = [
    call("1", "notes_find", '{"query":"list"}'),
    call("2", "notes_find", '{"query":"bad"}'),
    call("3", "something_else", "{}"),
  ];
  const answers = [
    () =>
      stream(
        {
          type: "response.output_item.added",
          item: { id: "w", type: "web_search_call" },
        },
        delta("a", "One moment."),
        { type: "response.output_item.done", item: thought },
        ...calls.flatMap((item) => [
          { type: "response.output_item.added", item },
          { type: "response.output_item.done", item },
        ]),
        done,
      ),
    () => stream(delta("b", "You need "), delta("b", "milk."), done),
  ];
  answer = () => answers.shift()!();
  assert.deepEqual(await turn(extras), {
    parts: ["One moment.", "\n\nYou need milk."],
    usage: { input: 18, output: 4, cached: 8 },
  });
  assert.deepEqual(doing.slice(0, 2), [
    "Searching the web…",
    "Checking Notes…",
  ]);
  assert.deepEqual(asked, [{ query: "list" }, { query: "bad" }]);
  const [first, second] = requests().slice(from);
  assert.deepEqual(
    first.tools.map((t: { type: string; name?: string }) => t.name ?? t.type),
    ["web_search", "posse"],
  );
  // The plan keeps nothing, so everything from the first pass goes back.
  assert.deepEqual(second.input.slice(3, 7), [thought, ...calls]);
  const outputs = second.input.slice(7);
  assert.deepEqual(
    outputs.map((o: { call_id: string }) => o.call_id),
    ["call-1", "call-2", "call-3"],
  );
  assert.match(outputs[0].output, /Milk/);
  assert.ok(!JSON.stringify(outputs).includes("private detail"));

  // Once a tool has shared something from the vault, the next pass can't search.
  let shared = false;
  from = requests().length;
  const later = [
    () => stream({ type: "response.output_item.done", item: calls[0] }, done),
    () => stream(delta("b", "Fine."), done),
  ];
  answer = () => later.shift()!();
  await turn({
    ...extras,
    closed: () => shared,
    tools: [
      { ...extras.tools![0], run: async () => ((shared = true), "Milk") },
    ],
  });
  assert.deepEqual(
    requests()
      .slice(from)
      .map((r) =>
        r.tools.map((t: { type: string; name?: string }) => t.name ?? t.type),
      ),
    [["web_search", "posse"], ["posse"]],
  );

  // It thinks as long as the person chose, and on its own terms otherwise.
  // On a call it always hurries.
  answer = () => stream(delta("b", "Fine."), done);
  for (const [extra, sent] of [
    [{}, undefined],
    [{ effort: "high" }, { effort: "high" }],
    [{ effort: "high", quick: true }, { effort: "low" }],
  ] as const) {
    await turn(extra);
    assert.deepEqual(requests().at(-1)!.reasoning, sent);
  }

  // Cyber access is only asked for when the person chose a level. If OpenAI
  // says no, the person hears it.
  assert.equal(requests().at(-1)!.access_programs, undefined);
  await turn({ cyber: "daybreak_blue" });
  assert.deepEqual(requests().at(-1)!.access_programs, {
    cyber: "daybreak_blue",
  });
  answer = () => json({ error: { code: "access_program_not_enabled" } }, 403);
  await assert.rejects(turn({ cyber: "daybreak_blue" }), /Cyber access/);

  // With an email on its card there may be nothing left to say.
  const silent = () => {
    const all = [
      () => stream({ type: "response.output_item.done", item: calls[0] }, done),
      () => stream(done),
    ];
    answer = () => all.shift()!();
  };
  silent();
  await assert.rejects(turn(extras));
  silent();
  await assert.rejects(turn({ ...extras, enough: () => false }));
  silent();
  assert.deepEqual((await turn({ ...extras, enough: () => true })).parts, []);

  // A workspace may not allow searching. The reply still comes, and it isn't
  // asked for again.
  from = requests().length;
  answer = () =>
    seen
      .at(-1)!
      .body.tools?.some((t: { type: string }) => t.type === "web_search")
      ? json(
          {
            error: {
              code: "subscription_sharing_unsupported_capability",
              param: "tools[0]",
            },
          },
          400,
        )
      : stream(delta("b", "Fine."), done);
  assert.deepEqual((await turn(extras)).parts, ["Fine."]);
  assert.deepEqual((await turn(extras)).parts, ["Fine."]);
  assert.equal(requests().length - from, 3);

  // A model that never stops asking is told to answer.
  answer = () =>
    seen.at(-1)!.body.tool_choice === "none"
      ? stream(delta("b", "Enough."), done)
      : stream({ type: "response.output_item.done", item: calls[0] }, done);
  assert.deepEqual((await turn(extras)).parts, ["Enough."]);
});

test("the plan's own searches are reported with what they looked for", async () => {
  const search = (id: string, action: object, status = "completed") => [
    {
      type: "response.output_item.added",
      item: { id, type: "web_search_call", status: "in_progress" },
    },
    {
      type: "response.output_item.done",
      item: { id, type: "web_search_call", status, action },
    },
  ];
  const looks: [string, object][] = [];
  answer = () =>
    stream(
      ...search("a", { type: "search", queries: ["best pasta", "pasta near"] }),
      ...search("b", { type: "search", query: "milk price" }),
      ...search("c", { type: "open_page", url: "https://example.com/menu" }),
      ...search("d", {
        type: "find_in_page",
        url: "https://example.com/menu",
        pattern: "vegan",
      }),
      ...search("e", { type: "something_new" }, "failed"),
      delta("t", "Here."),
      done,
    );
  await turn({ web: true, look: (id, news) => looks.push([id, news]) });
  assert.deepEqual(looks[0], ["a", { title: "Search the web" }]);
  assert.deepEqual(
    looks.filter((_, i) => i % 2),
    [
      ["a", "Search the web", "best pasta · pasta near", "done"],
      ["b", "Search the web", "milk price", "done"],
      ["c", "Open a page", "https://example.com/menu", "done"],
      ["d", "Look in a page", "vegan · https://example.com/menu", "done"],
      ["e", "Search the web", "", "failed"],
    ].map(([id, title, asked, state]) => [
      id,
      { title, state, ...(asked && { asked: [["", asked]] }) },
    ]),
  );
});

test("a pass is renewed once, and signing out ends it", async () => {
  const before = await login.accessToken();
  let asked = 0;
  refresh = () => void asked++;
  let refused = 0;
  answer = () =>
    seen.at(-1)!.pass === "Bearer " + before
      ? (refused++, json({}, 401))
      : stream(delta("b", "Hi"), done);
  // Two replies at once share one renewal, because a refresh works only once.
  const both = await Promise.all([turn(), turn()]);
  assert.deepEqual(
    both.map((x) => x.parts),
    [["Hi"], ["Hi"]],
  );
  assert.equal(asked, 1);
  assert.ok(refused >= 1);
  // Bad luck on the network keeps the sign-in.
  const now = await login.accessToken();
  refresh = () => json({}, 503);
  await assert.rejects(login.accessToken(now), /couldn’t renew/);
  assert.ok((await login.loginState()).direct);

  await login.endLogin();
  assert.equal(seen.at(-1)!.path, "/revoke");
  assert.match(seen.at(-1)!.body.token, /^refresh-/);
  assert.equal((await login.loginState()).direct, false);
  await assert.rejects(login.accessToken(), /signed out/);

  // Another account gets its own registration instead of taking over.
  refresh = () => undefined;
  identity = () => token(claims({ sub: "somebody else" }));
  assert.equal(await back(await begin()), false);
  assert.match((await login.loginState()).trouble, /different ChatGPT account/);
  const fresh = await begin();
  assert.equal(fresh.get("client_id"), "dynamic_agent_client");
  assert.equal(await back(fresh), true);

  // Someone who disconnected Posse has to sign in again.
  refresh = () => json({ error: "invalid_grant" }, 400);
  await assert.rejects(
    login.accessToken(await login.accessToken()),
    /signed out/,
  );
  assert.equal((await login.loginState()).direct, false);
});
