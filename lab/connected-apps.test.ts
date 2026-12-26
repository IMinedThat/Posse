import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  ConnectionError,
  NotApproved,
  Unreachable,
} from "../controller/native.ts";
import { PersonalLogin } from "../controller/composio-login.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { apps } from "../controller/app-catalog.ts";
import {
  field,
  known,
  named,
  purpose,
  toolName,
  type App,
  type AppAction,
  type Field,
  type Level,
} from "../controller/app-actions.ts";
import {
  authHeaders,
  personalAccounts,
  Approvals,
  combined,
  execute,
  inputs,
  ownAddress,
  parameters,
  validateKey,
} from "../controller/composio-api.ts";
import { email } from "../controller/drafts.ts";
import { official } from "../controller/official.ts";

const gmail = apps.find((t) => t.id === "gmail")!;
const send = gmail.actions.find((t) => t.slug === "GMAIL_SEND_EMAIL")!;
const mail = {
  recipient_email: "test@example.test",
  subject: "Test",
  body: "Draft",
};
const a = {
  app: "gmail",
  user: "local-user",
  id: "local-account",
  label: "Work",
  active: true,
  remote: "ca_fixture",
};
const signal = AbortSignal.timeout(10000);
const nothing = async () => {};
type Published = Record<
  string,
  Record<string, { type: string; required?: true; enum?: string[] }>
>;
// What docs.composio.dev/toolkits published on 23 December 2026, reduced to the
// fields Posse uses and the ones each action needs.
const published: Published = JSON.parse(
  readFileSync(new URL("app-schemas.json", import.meta.url), "utf8"),
);
const samples = {
  number: "7",
  email: "test@example.test",
  emails: "test@example.test, two@example.test",
  day: "2027-01-31",
  daystart: "2027-01-31",
  midnight: "2027-01-31",
  millis: "2027-01-31",
  utc: "2027-01-31T15:00:00+01:00",
  html: "Hello",
  mail: "Hello",
  page: "Title\nText",
  record: "Name: Test",
  rows: "one\ttwo\nthree\tfour",
};
const special: Record<string, string> = {
  recipient_email: "test@example.test",
  time_min: "2027-01-31T15:00:00Z",
  time_max: "2027-01-31T16:00:00Z",
  start_time: "2027-01-31T15:00:00Z",
  end_time: "2027-01-31T16:00:00Z",
  range: "Sheet1!A1",
  address: "A1",
};
function sample(action: AppAction, optional: boolean) {
  return Object.fromEntries(
    Object.keys(action.fields).flatMap((k) => {
      const f = field(action, k);
      if (f.optional && !optional) return [];
      const end = /^end_datetime$/.test(k) && "2027-01-31T16:00:00+01:00";
      const start = /^start_datetime$/.test(k) && samples.utc;
      // Nobody is on an email twice.
      const copy = /^b?cc/.exec(k)?.[0];
      const value =
        f.choices?.[0] ||
        (copy && samples.emails.replaceAll("@", `.${copy}@`)) ||
        end ||
        start ||
        (f.as ? samples[f.as] : (special[k] ?? "text"));
      return [[k, value]];
    }),
  );
}
// What a bot can use, and what only Posse asks.
const all = ({ actions, owner }: App) => [
  ...actions,
  ...(owner ? [owner] : []),
];
test("each managed app is findable and offers explicit tool fields", () => {
  const slugs = new Set<string>();
  assert.equal(new Set(apps.map((a) => a.id)).size, apps.length);
  assert.equal(new Set(apps.map((a) => a.name)).size, apps.length);
  for (const app of apps) {
    const known = official.some((o) => o.name === app.name);
    assert(known ? !app.shelf : app.shelf && app.words, app.name);
    assert(
      app.actions.some((t) => !t.write),
      app.name + " can be read",
    );
    // Whose mailbox it is only matters where emails go out.
    assert.equal(
      !!app.owner,
      app.actions.some((t) => t.draft),
      app.name,
    );
    assert(!app.owner?.write);
    for (const action of all(app)) {
      const { slug } = action;
      assert(slug.startsWith(app.id.toUpperCase() + "_"), slug);
      assert(!slugs.has(slug), slug);
      slugs.add(slug);
      assert.equal(parameters(action).additionalProperties, false);
      const paths = Object.keys(action.fields).map(
        (k) => field(action, k).into ?? k,
      );
      assert.equal(new Set(paths).size, paths.length, slug);
      assert(!paths.some((path) => Object.hasOwn(action.fixed, path)), slug);
    }
  }
  assert.deepEqual(slugs, new Set(Object.keys(published)));
});
test("every action sends what its published definition accepts", () => {
  const kind = (v: unknown) =>
    Array.isArray(v) ? "array" : v === null ? "null" : typeof v;
  for (const action of apps.flatMap(all))
    for (const optional of [true, false]) {
      const schema = published[action.slug];
      const sent = inputs(action, sample(action, optional));
      for (const [k, value] of Object.entries(sent)) {
        const at = action.slug + "." + k;
        assert(schema[k], at + " is not published");
        const { type, enum: allowed } = schema[k];
        assert.equal(kind(value), type === "integer" ? "number" : type, at);
        if (allowed) assert(allowed.includes(String(value)), at);
        for (const f of Object.keys(action.fields))
          if ((field(action, f).into ?? f) === k && allowed)
            for (const choice of field(action, f).choices ?? [])
              assert(allowed.includes(choice), at + " " + choice);
      }
      for (const [k, { required }] of Object.entries(schema))
        if (required) assert(k in sent, action.slug + " needs " + k);
    }
});
test("tool names fit every model provider and stay unique", () => {
  const account = "12345678-0000-4000-8000-000000000000";
  const names = apps.flatMap((a) => [
    toolName(a.id.toUpperCase(), account),
    // A new email is written with one tool, whatever mailbox it goes out from.
    ...a.actions
      .filter((t) => t.draft !== email.draft)
      .map((t) => toolName(known(t), account)),
  ]);
  names.push(email.draft!);
  assert.equal(new Set(names).size, names.length);
  for (const name of names)
    assert.match("mcp__posse__" + name, /^[A-Za-z0-9_-]{1,64}$/);
});
const act = (slug: string) =>
  apps.flatMap((a) => a.actions).find((t) => t.slug === slug)!;
const custom = (fields: AppAction["fields"], fixed = {}): AppAction => ({
  slug: "TEST_ACTION",
  title: "Test",
  write: true,
  fields,
  fixed,
});
test("plain boxes become the values a service expects", () => {
  const one = (as: Field["as"], value: unknown) =>
    inputs(custom({ x: { label: "X", as } }), { x: value }).x;
  assert.equal(one("number", "42"), 42);
  assert.equal(one("number", 42), 42);
  assert.equal(one("day", "2027-02-28"), "2027-02-28");
  assert.equal(one("daystart", "2027-01-31"), "2027-01-31T00:00:00Z");
  assert.equal(one("midnight", "2027-01-31"), "2027-01-31T00:00:00");
  assert.equal(one("millis", "2027-01-31"), Date.UTC(2027, 0, 31));
  assert.equal(one("utc", "2027-01-31T15:00:00+01:00"), "2027-01-31T14:00:00Z");
  assert.equal(
    one("html", "<img src=x>\nA & B"),
    "<p>&lt;img src=x&gt;</p><p>A &amp; B</p>",
  );
  assert.match(String(one("page", "Plan\n<b>")), /<title>Plan<.*&lt;b&gt;/);
  assert.deepEqual(one("record", "Name: Ann\nLink: https://a.test"), {
    Name: "Ann",
    Link: "https://a.test",
  });
  for (const [as, value] of [
    ["number", "1e9"],
    ["number", "seven"],
    ["day", "2027-02-30"],
    ["millis", "31/01/2027"],
    ["utc", "2027-01-31T15:00:00"],
    ["email", "a@b.test,c@d.test"],
    ["record", "no colon"],
  ] as const)
    assert.throws(() => one(as, value), as + " " + value);
  assert.deepEqual(
    inputs(
      custom({ a: { label: "A", into: "data.list.0.id" }, b: "B" }, { c: 1 }),
      { a: "1", b: "2" },
    ),
    { data: { list: [{ id: "1" }] }, b: "2", c: 1 },
  );
});
test("empty optional boxes are left out and unknown ones are refused", () => {
  const action = custom({
    q: "Search",
    kind: { label: "Kind", optional: true, choices: ["a", "b"] },
  });
  assert.deepEqual(inputs(action, { q: "x", kind: "" }), { q: "x" });
  assert.throws(() => inputs(action, { q: "x", kind: "c" }), /Optional: kind/);
  assert.throws(() => inputs(action, { kind: "a" }), /Needed: q/);
  assert.throws(() => inputs(action, { q: "x", cc: "y" }), /Check the fields/);
  assert.deepEqual(parameters(action).required, ["q"]);
});
test("Excel writes stay inside the shown range and never run formulas", () => {
  const action = apps
    .find((a) => a.id === "excel")!
    .actions.find((t) => t.write)!;
  const args = { ...sample(action, true), address: "B2:C3" };
  const values = (text: string) => inputs(action, { ...args, values: text });
  assert.deepEqual(values("a\t-1\nb\t2").values, [
    ["a", "-1"],
    ["b", "2"],
  ]);
  assert.throws(() => values("a\tb"), /exact range/);
  assert.throws(() => values("a\t=1+1\nb\t2"), /Formulas/);
  assert.throws(() => values("a\t-A1\nb\t2"), /Formulas/);
});
test("one tool per account keeps the same actions and fields", () => {
  const slack = apps.find((a) => a.id === "slack")!;
  const { description, parameters: shape } = combined(slack.actions);
  const properties: Record<string, { enum?: string[] }> = shape.properties;
  assert.deepEqual(
    properties.action.enum,
    slack.actions.map((t) => t.slug),
  );
  for (const t of slack.actions) {
    assert(description.includes(t.slug + ": " + t.title));
    for (const k of Object.keys(t.fields)) assert(properties[k], k);
  }
  assert.equal(shape.additionalProperties, false);
  // No action may use this name for a field of its own.
  for (const t of apps.flatMap((a) => a.actions))
    assert(!Object.hasOwn(t.fields, "action"), t.slug);
});
test("a bot can show an email, and has no action that sounds like sending one", () => {
  const emails = apps.flatMap((a) =>
    a.actions.filter((t) => t.draft).map((t) => [a.id, t.slug, t.draft]),
  );
  assert.deepEqual(emails, [
    ["gmail", "GMAIL_SEND_EMAIL", email.draft],
    ["gmail", "GMAIL_REPLY_TO_THREAD", "GMAIL_SHOW_REPLY_DRAFT"],
    ["outlook", "OUTLOOK_SEND_EMAIL", email.draft],
    ["outlook", "OUTLOOK_REPLY_EMAIL", "OUTLOOK_SHOW_REPLY_DRAFT"],
  ]);
  for (const { actions } of [{ actions: [email] }, ...apps])
    for (const action of actions) {
      if (action.draft) {
        assert.ok(action.write);
        assert.match(purpose(action), /^Shows the person .* on a card/);
        // What a new version can differ in is its text, and that comes last.
        const last = Object.keys(action.fields).at(-1)!;
        assert.match(named(action, last), /^(?:Message|Reply)$/);
      } else {
        assert.equal(known(action), action.slug);
        // Whatever else puts an email somewhere needs a word for the folder.
        assert.equal(!!action.folder, /_DRAFT/.test(action.slug), action.slug);
        assert.doesNotMatch(action.slug, /SEND_E?MAIL|REPLY_E?MAIL/);
      }
    }
  const { description, parameters: boxes } = combined(gmail.actions);
  const names = boxes.properties.action as { enum: string[] };
  assert.ok(names.enum.includes("GMAIL_SHOW_REPLY_DRAFT"));
  assert.ok(!names.enum.includes("GMAIL_REPLY_TO_THREAD"));
  assert.doesNotMatch(description, /_SEND_|REPLY_TO/);
  assert.match(
    description,
    /GMAIL_SHOW_REPLY_DRAFT: Shows the person an answer to an email on a card[^\n]*It sends nothing\. Only they can\. Fields/,
  );
  assert.match(description, /GMAIL_CREATE_EMAIL_DRAFT:.*\(changes the/);
});
test("the own address is found in whatever a mailbox calls it", () => {
  const found = (answer: unknown) => ownAddress(JSON.stringify(answer));
  const gmail = { emailAddress: "sam@acme.test", messagesTotal: 12 };
  assert.equal(found(gmail), "sam@acme.test");
  assert.equal(found({ data: { response_data: gmail } }), "sam@acme.test");
  const outlook = { displayName: "Sam", mail: null };
  assert.equal(
    found({ ...outlook, userPrincipalName: "sam@acme.test" }),
    "sam@acme.test",
  );
  assert.equal(
    found({ mail: "sam@acme.test", userPrincipalName: "s1@acme.test" }),
    "sam@acme.test",
  );
  // A guest's sign-in name only looks like one, and other people's aren't it.
  const guest = "sam_acme.test#EXT#@corp.test";
  for (const answer of [
    { ...outlook, userPrincipalName: guest },
    { manager: "leo@acme.test", contacts: [{ email: "ana@acme.test" }] },
    { emailAddress: "sam" },
    { a: { b: { c: { d: gmail } } } },
    "sam@acme.test",
    null,
    [],
  ])
    assert.equal(found(answer), undefined, JSON.stringify(answer));
  assert.equal(ownAddress("not JSON"), undefined);
});
test("services that only report money have no way to move it", () => {
  for (const id of ["stripe", "quickbooks", "ynab"])
    assert(!apps.find((a) => a.id === id)!.actions.some((t) => t.write), id);
  assert.deepEqual(act("SUPABASE_RUN_READ_ONLY_QUERY").write, false);
});
test("the controller rejects credential substitution, unclear recipients, headers and arbitrary fields", async () => {
  await assert.rejects(validateKey("uak_fixture"), /Platform/);
  for (const args of [
    { ...mail, cc: ["hidden@example.test"] },
    { ...mail, account: "other" },
    { ...mail, subject: "Test\r\nBcc: x" },
    // Whoever is no address, or on it twice, isn't quietly left out.
    { ...mail, recipient_email: "x@example.test, y@" },
    { ...mail, recipient_email: "x@example.test", bcc: "X@example.test" },
    { ...mail, extra_recipients: "x@example.test" },
    { ...mail, body: "" },
    { ...mail, attachment: "local" },
    { ...mail, tool_slug: "COMPOSIO_MULTI_EXECUTE_TOOL" },
  ])
    assert.throws(() => inputs(send, args));
  assert.deepEqual(inputs(send, mail), {
    ...mail,
    is_html: false,
    include_signature: false,
  });
});
test("write access is bound to one exact account, operation and approved payload", async () => {
  const calls: { path: string; body: any }[] = [];
  const remote = async (_key: unknown, path: string, body?: object) => {
    calls.push({ path, body });
    return path.endsWith("/execute")
      ? { result_type: "completed", data: { ok: true } }
      : { session_id: "trs_fixture" };
  };
  const run = (level: Level, approve = nothing, check = nothing) =>
    execute("fixture", a, send, mail, level, check, approve, signal, remote);
  for (const level of ["off", "read"] as const)
    await assert.rejects(run(level), /disabled/);
  await assert.rejects(
    run("ask", async () => {
      throw Error("Declined");
    }),
    /Declined/,
  );
  assert.equal(calls.length, 0);
  let approved = 0;
  await run("ask", async () => {
    approved++;
  });
  assert.equal(approved, 1);
  assert.equal(calls.length, 2);
  const config = calls[0].body;
  assert.equal(config.instant, false);
  assert.equal(config.proxy_execute.enable, false);
  assert.equal(config.workbench.enable, false);
  assert.equal(config.manage_connections.enable, false);
  assert.deepEqual(config.tools, { gmail: { enable: [send.slug] } });
  assert.deepEqual(config.connected_accounts, { gmail: [a.remote] });
  assert.deepEqual(calls[1], {
    path: "/tool_router/session/trs_fixture/execute",
    body: {
      tool_slug: send.slug,
      account: a.remote,
      arguments: inputs(send, mail),
    },
  });
  let checks = 0;
  await assert.rejects(
    run(
      "full",
      async () => {
        assert.fail();
      },
      async () => {
        if (++checks > 1) throw Error("Revoked");
      },
    ),
    /Revoked/,
  );
  assert.equal(calls.length, 3);
  await assert.rejects(
    execute(
      "fixture",
      { ...a, app: "github" },
      send,
      mail,
      "full",
      nothing,
      nothing,
      signal,
      remote,
    ),
    /Wrong account/,
  );
});
test("a person reads the name of a box without the hints for a model", () => {
  assert.equal(named(send, "recipient_email"), "To");
  assert.equal(
    named(act("GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND"), "range"),
    "Sheet and A1 range of the table",
  );
  assert.equal(named(email, "to"), "To");
  for (const action of [email, ...apps.flatMap((app) => app.actions)]) {
    const names = Object.keys(action.fields).map((k) => named(action, k));
    assert.doesNotMatch(names.join(), /e\.g\.|\)$/, action.slug);
    assert.ok(names.every(Boolean), action.slug);
    assert.equal(new Set(names).size, names.length, action.slug);
  }
});
test("a change is announced right before it goes out, and only then", async () => {
  const order: string[] = [];
  const remote = async (_key: unknown, path: string) => {
    order.push(path.endsWith("/execute") ? "goes out" : "session");
    return path.endsWith("/execute")
      ? { result_type: "completed", data: { ok: true } }
      : { session_id: "trs_fixture" };
  };
  const say = (what: string) => async () => void order.push(what);
  const run = (action: AppAction, args: object, sent = say("sent")) =>
    execute(
      "fixture",
      a,
      action,
      args as Record<string, unknown>,
      "ask",
      say("check"),
      say("approve"),
      signal,
      remote,
      sent,
    );
  await run(send, mail);
  assert.deepEqual(order, [
    "check",
    "approve",
    "session",
    "check",
    "sent",
    "goes out",
  ]);
  // The reply ended at the last moment.
  order.length = 0;
  await assert.rejects(
    run(send, mail, async () => {
      throw Error("This reply was stopped.");
    }),
    /stopped/,
  );
  assert.ok(!order.includes("goes out"));
  // Looking something up changes nothing.
  order.length = 0;
  await run(act("GMAIL_FETCH_EMAILS"), { query: "invoice" });
  assert.deepEqual(order, ["check", "session", "check", "goes out"]);
});
test("a question that got no yes says which way it ended", async () => {
  const how = (wait: Promise<void>) =>
    wait.then(
      () => "yes",
      (e) => (e instanceof NotApproved ? e.how : e),
    );
  const review = { id: "one", title: "Send" };
  const approvals = new Approvals(20);
  const no = how(approvals.wait("a", review, signal));
  approvals.decide("a", "one", false);
  assert.equal(await no, "declined");
  assert.equal(await how(approvals.wait("a", review, signal)), "late");
  const stop = new AbortController();
  const over = how(approvals.wait("a", review, stop.signal));
  stop.abort();
  assert.equal(await over, "over");
});
test("a decision is single-use, scoped to the requesting bot and cancelled on abort", async () => {
  const approvals = new Approvals();
  const review = { id: "one", title: "Send" };
  const waiting = approvals.wait("a", review, signal);
  assert.deepEqual(approvals.waiting(), { a: "Send" });
  assert.throws(() => approvals.decide("b", "one", true));
  approvals.decide("a", "one", true);
  await waiting;
  assert.throws(() => approvals.decide("a", "one", true));
  const denied = approvals.wait("a", review, signal);
  approvals.decide("a", "one", false);
  await assert.rejects(denied, /Not approved/);
  const cancel = new AbortController();
  const stopped = approvals.wait("a", review, cancel.signal);
  cancel.abort();
  await assert.rejects(stopped, /Not approved/);
  assert.deepEqual(approvals.waiting(), {});
});
test("unknown write outcomes never trigger a second execution", async () => {
  let attempts = 0;
  await assert.rejects(
    execute(
      "fixture",
      a,
      send,
      mail,
      "full",
      nothing,
      nothing,
      signal,
      async (_, path) => {
        if (!path.endsWith("/execute")) return { session_id: "trs_fake" };
        attempts++;
        throw Error("private response");
      },
    ),
    /Do not repeat/,
  );
  assert.equal(attempts, 1);
});
test("spreadsheet writes stay inside the reviewed rectangle and use literal values", () => {
  const update = apps
    .find((t) => t.id === "googlesheets")!
    .actions.find((t) => t.slug === "GOOGLESHEETS_VALUES_UPDATE")!;
  const args = {
    spreadsheet_id: "abc",
    range: "Tasks!Z1:AA2",
    values: "one\ttwo\nthree\t=SUM(A1)",
  };
  assert.deepEqual(inputs(update, args), {
    ...args,
    values: [
      ["one", "two"],
      ["three", "=SUM(A1)"],
    ],
    value_input_option: "RAW",
    auto_expand_sheet: false,
  });
  for (const range of ["A1", "Sheet1!A1", "Sheet1!A2:B1", "Sheet1!A1:B3"])
    assert.throws(() => inputs(update, { ...args, range }));
});

const personal = {
  token: "uak_fixture_abcdefgh",
  org: "org_fixture",
  project: "proj_demo",
  user: "user_demo",
  name: "Demo",
};
function loginFixture(overrides: Record<string, unknown> = {}) {
  let now = 0;
  const calls: { headers: Record<string, string>; path: string; body: any }[] =
    [];
  const login = new PersonalLogin(
    async (headers, path, body) => {
      calls.push({ headers, path, body });
      const session = {
        id: "session",
        code: "ABC-123",
        expiresAt: new Date(900000).toISOString(),
      };
      if (path === "/cli/create-session")
        return {
          ...session,
          status: "pending",
          code_challenge_method: "S256",
          ...overrides,
        };
      if (path === "/cli/get-session?id=session")
        return { ...session, status: "linked", api_key: personal.token };
      if (path === "/org/list?limit=100")
        return {
          organizations: [{ id: "org_2", name: "Other" }],
          next_cursor: "next",
        };
      if (path === "/org/list?limit=100&cursor=next")
        return { organizations: [{ id: personal.org, name: personal.name }] };
      if (path === "/org/consumer/project/resolve")
        return {
          org_id: personal.org,
          project_nano_id: personal.project,
          consumer_user_id: personal.user,
        };
      throw Error("unexpected request");
    },
    () => now,
  );
  return {
    login,
    calls,
    tick: (ms = 5000) => {
      now += ms;
    },
  };
}
test("personal approval binds proof and explicitly selects the For You organization", async () => {
  const { login, calls, tick } = loginFixture();
  const { attempt, url } = await login.begin();
  assert.equal(url, "https://dashboard.composio.dev/?cliKey=session");
  assert.equal(await login.advance(attempt), undefined);
  assert.equal(calls.length, 1);
  tick();
  assert.equal(await login.advance(attempt), undefined);
  const verifier = calls[1].headers["x-cli-session-secret"];
  assert.equal(
    calls[0].body.code_challenge,
    createHash("sha256").update(verifier).digest("base64url"),
  );
  assert.equal(calls[0].body.scope, "user");
  assert.deepEqual(calls[0].headers, {});
  assert.deepEqual(calls[2].headers, { "x-user-api-key": personal.token });
  assert.equal(login.view()?.organizations?.length, 2);
  for (const secret of [personal.token, verifier])
    assert(!JSON.stringify(login.view()).includes(secret));
  assert.deepEqual(await login.advance(attempt, personal.org), personal);
  assert.deepEqual(calls.at(-1)?.headers, {
    "x-org-id": personal.org,
    "x-user-api-key": personal.token,
  });
  assert.equal(login.view(), undefined);
  await assert.rejects(login.advance(attempt));
  assert.deepEqual(authHeaders(personal), {
    "x-user-api-key": personal.token,
    "x-org-id": personal.org,
    "x-project-id": personal.project,
  });
  assert.deepEqual(authHeaders("project"), { "x-api-key": "project" });
});
test("reject unbound, expired, cancelled or out-of-scope sign-ins", async () => {
  for (const override of [
    { code_challenge_method: null },
    { id: "a&skip=true" },
    { expiresAt: "invalid" },
  ])
    await assert.rejects(loginFixture(override).login.begin());
  for (const mode of ["cancel", "expire", "unknown"]) {
    const { login, tick, calls } = loginFixture();
    const { attempt } = await login.begin();
    if (mode === "cancel") login.cancel(attempt);
    if (mode === "expire") tick(600001);
    if (mode === "unknown") {
      tick();
      await login.advance(attempt);
    }
    await assert.rejects(login.advance(attempt, "org_other"));
    assert.equal(login.view(), undefined);
    assert(!calls.some((c) => c.path.endsWith("/resolve")));
  }
});
test("For You imports only the requested private active accounts and strips secrets", async () => {
  const item = {
    toolkit: { slug: "gmail" },
    id: "ca_me",
    status: "ACTIVE",
    alias: "Home",
    state: { val: { token: "private" } },
  };
  const rows = await personalAccounts(personal, "gmail", async (key, path) => {
    assert.equal(key, personal);
    assert.match(
      path,
      /user_ids=user_demo&toolkit_slugs=gmail&account_type=PRIVATE/,
    );
    return {
      items: [
        item,
        { ...item, user_id: "other" },
        { ...item, experimental: { account_type: "SHARED" } },
        { ...item, status: "EXPIRED" },
        { ...item, toolkit: { slug: "github" } },
        { ...item, is_disabled: true },
      ],
    };
  });
  assert.deepEqual(rows, [{ remote: "ca_me", label: "Home" }]);
  await assert.rejects(
    execute(personal, a, send, mail, "full", nothing, nothing, signal),
    /Wrong personal/,
  );
});
test("a dropped connection keeps a sign-in waiting and never hides a refusal", async () => {
  let broken: Error | undefined;
  let reads = 0;
  const session = {
    id: "session",
    code: "ABC-123",
    expiresAt: new Date(900000).toISOString(),
  };
  let now = 0;
  const login = new PersonalLogin(
    async (_, path) => {
      if (path === "/cli/create-session")
        return { ...session, status: "pending", code_challenge_method: "S256" };
      if (path.startsWith("/cli/get-session")) {
        if (broken) throw broken;
        // The approval can be read only once.
        assert.equal(++reads, 1);
        broken = new Unreachable("offline");
        return { ...session, status: "linked", api_key: personal.token };
      }
      if (broken) throw broken;
      return { organizations: [{ id: personal.org, name: personal.name }] };
    },
    () => now,
  );
  const { attempt } = await login.begin();
  const poll = () => {
    now += 5000;
    return login.advance(attempt);
  };
  broken = new Unreachable("offline");
  assert.equal(await poll(), undefined);
  assert.ok(login.view(), "still waiting");
  broken = undefined;
  assert.equal(await poll(), undefined);
  assert.equal(reads, 1);
  assert.ok(login.view(), "approved, and still waiting for the network");
  broken = new ConnectionError("Refused");
  await assert.rejects(poll(), /Refused/);
  assert.equal(login.view(), undefined);
});
test("nobody answering is told apart from a refusal, and every waiting bot is listed", async () => {
  const approvals = new Approvals(20);
  const review = { id: "one", title: "Send email" };
  const late = approvals.wait("a", review, signal);
  const other = approvals.wait("b", { ...review, id: "two" }, signal);
  assert.deepEqual(approvals.waiting(), { a: "Send email", b: "Send email" });
  approvals.decide("b", "two", false);
  await assert.rejects(other, /^Error: Not approved\. /);
  await assert.rejects(late, /nobody answered in time/);
  assert.deepEqual(approvals.waiting(), {});
});
test("an event can start without an end, but a moved one needs both in order", () => {
  const zoom = apps.find((a) => a.id === "zoom")!.actions.find((t) => t.write)!;
  assert.doesNotThrow(() => inputs(zoom, sample(zoom, true)));
  const move = act("GOOGLECALENDAR_PATCH_EVENT");
  const args = sample(move, true);
  assert.deepEqual(inputs(move, args), {
    ...args,
    calendar_id: "primary",
    send_updates: "none",
  });
  assert.throws(() => inputs(move, { ...args, end_time: args.start_time }));
});
