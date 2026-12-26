// Stands in for Composio and for Gmail, Calendar, Drive, Sheets and GitHub behind
// it. Everything is made up and lives in this process. It answers the way
// docs.composio.dev describes and refuses inputs that aren't in app-schemas.json.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { readFileSync } from "node:fs";

const schemas = JSON.parse(
  readFileSync(new URL("app-schemas.json", import.meta.url), "utf8"),
);
const kind = (v) =>
  Array.isArray(v) ? "array" : v === null ? "null" : typeof v;
function checked(slug, args) {
  const schema = schemas[slug];
  assert.ok(schema, slug + " isn’t published");
  for (const [k, v] of Object.entries(args)) {
    assert.ok(schema[k], slug + "." + k + " isn’t published");
    const { type, enum: allowed } = schema[k];
    assert.equal(kind(v), type === "integer" ? "number" : type, slug + "." + k);
    if (type === "integer") assert(Number.isInteger(v), slug + "." + k);
    if (allowed) assert(allowed.includes(String(v)), slug + "." + k);
  }
  for (const [k, { required }] of Object.entries(schema))
    if (required) assert.ok(k in args, slug + " needs " + k);
}
class No extends Error {}
const missing = (what) => {
  throw new No(`404 Client Error: ${what} was not found`);
};

export function appsBehind() {
  const world = {
    mail: [
      {
        id: "m1",
        thread: "t1",
        from: "ana@example.test",
        to: ["sam@example.test"],
        subject: "Offsite budget",
        body: "Can you confirm 4200 by Friday?",
      },
    ],
    sent: [],
    kept: [],
    people: [{ name: "Ana Example", email: "ana@example.test" }],
    events: [
      {
        id: "e1",
        summary: "Standup",
        start: "2027-03-01T09:00:00Z",
        end: "2027-03-01T09:30:00Z",
      },
    ],
    files: [
      { id: "f1", name: "Offsite plan", mimeType: "text/plain", text: "Plan" },
    ],
    sheets: {
      s1: {
        title: "Budget",
        Costs: [
          ["Item", "Cost"],
          ["Venue", "3000"],
        ],
      },
    },
    issues: [{ number: 1, title: "Login fails", body: "It loops", notes: [] }],
  };
  let made = 1;
  const id = (letter) => letter + ++made;
  const thread = (t) =>
    [...world.mail, ...world.sent].filter((m) => m.thread === t);
  const sheet = (s) => world.sheets[s] ?? missing("Requested entity");
  const place = (range) => {
    const [name, cells] = range.split("!");
    const [from, to = from] = cells.split(":");
    const cell = (c) => {
      const [, a, n] = /^([A-Z])(\d+)$/.exec(c);
      return [n - 1, a.charCodeAt(0) - 65];
    };
    return { name, from: cell(from), to: cell(to) };
  };
  const repo = ({ owner, repo }) =>
    (owner === "acme" && repo === "site") || missing("Not Found: repository");
  const issue = (a) =>
    repo(a) &&
    (world.issues.find((i) => i.number === a.issue_number) ??
      missing("Not Found: issue"));
  const to = (a) => [a.recipient_email, ...(a.extra_recipients ?? [])];
  const does = {
    GMAIL_GET_PROFILE: () => ({ emailAddress: "sam@example.test" }),
    GMAIL_FETCH_EMAILS: ({ query }) => ({
      messages: world.mail
        .filter((m) =>
          (m.subject + m.body + m.from)
            .toLowerCase()
            .includes(query.toLowerCase()),
        )
        .map(({ id, thread, subject, from }) => ({
          messageId: id,
          threadId: thread,
          subject,
          from,
        })),
    }),
    GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID: ({ message_id }) =>
      world.mail.find((m) => m.id === message_id) ?? missing("Message"),
    GMAIL_FETCH_MESSAGE_BY_THREAD_ID: ({ thread_id }) => ({
      messages: thread(thread_id),
    }),
    GMAIL_SEARCH_PEOPLE: ({ query }) => ({
      results: world.people.filter((p) => p.name.includes(query)),
    }),
    GMAIL_CREATE_EMAIL_DRAFT(a) {
      world.kept.push(a);
      return { id: id("d") };
    },
    GMAIL_SEND_EMAIL(a) {
      const one = { id: id("m"), thread: id("t"), to: to(a), ...a };
      world.sent.push(one);
      return { id: one.id, threadId: one.thread };
    },
    GMAIL_REPLY_TO_THREAD(a) {
      if (!thread(a.thread_id).length) missing("Thread");
      const one = { id: id("m"), thread: a.thread_id, to: to(a), ...a };
      world.sent.push(one);
      return { id: one.id, threadId: one.thread };
    },
    GOOGLECALENDAR_FIND_EVENT: ({ time_min, time_max }) => ({
      event_data: {
        event_data: world.events.filter(
          (e) => e.start < time_max && e.end > time_min,
        ),
      },
    }),
    GOOGLECALENDAR_FIND_FREE_SLOTS({ time_min, time_max, items }) {
      assert.deepEqual(items, ["primary"]);
      const free = [];
      let from = time_min;
      for (const e of world.events
        .filter((e) => e.start < time_max && e.end > time_min)
        .sort((a, b) => (a.start < b.start ? -1 : 1))) {
        if (e.start > from) free.push({ start: from, end: e.start });
        if (e.end > from) from = e.end;
      }
      if (from < time_max) free.push({ start: from, end: time_max });
      return { calendars: { primary: { free } } };
    },
    GOOGLECALENDAR_CREATE_EVENT(a) {
      assert.equal(a.send_updates, "none");
      const event = {
        id: id("e"),
        summary: a.summary,
        start: a.start_datetime,
        end: a.end_datetime,
      };
      world.events.push(event);
      return { response_data: event };
    },
    GOOGLECALENDAR_PATCH_EVENT(a) {
      assert.equal(a.send_updates, "none");
      const event =
        world.events.find((e) => e.id === a.event_id) ?? missing("Event");
      Object.assign(event, { start: a.start_time, end: a.end_time });
      return { response_data: event };
    },
    GOOGLEDRIVE_FIND_FILE: ({ q }) => ({
      files: world.files
        .filter((f) => f.name.toLowerCase().includes(q.toLowerCase()))
        .map(({ text, ...f }) => f),
    }),
    GOOGLEDRIVE_CREATE_FOLDER({ name }) {
      const folder = { id: id("f"), name, mimeType: "folder" };
      world.files.push(folder);
      return folder;
    },
    GOOGLEDRIVE_CREATE_FILE_FROM_TEXT(a) {
      const file = {
        id: id("f"),
        name: a.file_name,
        mimeType: a.mime_type,
        text: a.text_content,
      };
      world.files.push(file);
      return { id: file.id, name: file.name };
    },
    GOOGLESHEETS_SEARCH_SPREADSHEETS: ({ query }) => ({
      spreadsheets: Object.entries(world.sheets)
        .filter(([, s]) => s.title.includes(query))
        .map(([id, { title }]) => ({ id, name: title })),
    }),
    GOOGLESHEETS_GET_SHEET_NAMES: ({ spreadsheet_id }) => ({
      sheet_names: Object.keys(sheet(spreadsheet_id)).filter(
        (k) => k !== "title",
      ),
    }),
    GOOGLESHEETS_VALUES_GET({ spreadsheet_id, range }) {
      const { name, from, to } = place(range);
      const rows = sheet(spreadsheet_id)[name] ?? missing("Sheet");
      return {
        range,
        values: rows
          .slice(from[0], to[0] + 1)
          .map((r) => r.slice(from[1], to[1] + 1)),
      };
    },
    GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND(a) {
      assert.equal(a.valueInputOption, "RAW");
      const rows = sheet(a.spreadsheetId)[place(a.range).name];
      rows.push(...a.values);
      return { updates: { updatedRows: a.values.length } };
    },
    GOOGLESHEETS_CREATE_GOOGLE_SHEET1({ title }) {
      const one = id("s");
      world.sheets[one] = { title, Sheet1: [] };
      return { spreadsheet_id: one };
    },
    GOOGLESHEETS_VALUES_UPDATE(a) {
      assert.equal(a.value_input_option, "RAW");
      const { name, from } = place(a.range);
      const rows = (sheet(a.spreadsheet_id)[name] ??= []);
      a.values.forEach((row, y) =>
        row.forEach((value, x) => {
          (rows[from[0] + y] ??= [])[from[1] + x] = value;
        }),
      );
      return { updatedRange: a.range };
    },
    GITHUB_SEARCH_REPOSITORIES: ({ q }) => ({
      items: "acme/site".includes(q) ? [{ full_name: "acme/site" }] : [],
    }),
    GITHUB_SEARCH_ISSUES_AND_PULL_REQUESTS: ({ q }) => ({
      items: world.issues
        .filter((i) => i.title.toLowerCase().includes(q.split(" ").at(-1)))
        .map(({ number, title }) => ({ number, title })),
    }),
    GITHUB_GET_AN_ISSUE: (a) => issue(a),
    GITHUB_GET_A_PULL_REQUEST: (a) =>
      repo(a) && a.pull_number === 2
        ? { number: 2, title: "Fix login", state: "open" }
        : missing("Not Found: pull request"),
    GITHUB_CREATE_AN_ISSUE(a) {
      repo(a);
      const one = {
        number: world.issues.length + 2,
        title: a.title,
        body: a.body,
        notes: [],
      };
      world.issues.push(one);
      return { number: one.number, title: one.title };
    },
    GITHUB_CREATE_AN_ISSUE_COMMENT(a) {
      issue(a).notes.push(a.body);
      return { id: world.issues.length };
    },
  };
  return {
    world,
    does: Object.keys(does),
    run(slug, args) {
      checked(slug, args);
      const act = does[slug];
      assert.ok(act, slug + " isn’t part of this stand-in");
      return act(args);
    },
  };
}

const failed = (error) => ({
  result_type: "failed",
  data: {},
  error,
  log_id: "log",
});
// What a service says when something is wrong, in the words of each one.
export const says = {
  googleScope: failed(
    '{"error":{"code":403,"message":"Request had insufficient authentication scopes.","status":"PERMISSION_DENIED","details":[{"reason":"ACCESS_TOKEN_SCOPE_INSUFFICIENT"}]}}',
  ),
  googleForbidden: failed(
    '{"error":{"code":403,"message":"The caller does not have permission","status":"PERMISSION_DENIED"}}',
  ),
  googleRevoked: failed("invalid_grant: Token has been expired or revoked."),
  githubScope: failed(
    "403 Client Error: Resource not accessible by integration",
  ),
  githubLimit: failed("403 Client Error: API rate limit exceeded for user"),
  timedOut: failed("Request timed out after 25s"),
  broken: failed('{"error":{"code":503,"message":"Backend Error"}}'),
  odd: failed("Something went wrong"),
};

export async function composio() {
  const behind = appsBehind();
  const service = {
    ...behind,
    keys: new Map([["ak_fixture_project_one", "one"]]),
    // Whoever approves in the browser gets this pass.
    pass: "uak_fixture_personal_one",
    org: "org_fixture",
    accounts: new Map(),
    // Every use of an action that reached the service, also one that failed.
    ran: [],
    // Each one answers the next use of an action instead of the app: a body, a
    // status with a body, "drop", "hang", "late" (it is done, and nobody hears
    // about it) or "junk".
    next: [],
    asked: [],
  };
  const sessions = new Map();
  let made = 0;
  const server = createServer(async (req, res) => {
    const answer = (body, status = 200, headers = {}) =>
      res.writeHead(status, headers).end(JSON.stringify(body));
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    const url = new URL(req.url.replace("/api/v3.1", ""), "http://stand-in");
    const path = url.pathname;
    service.asked.push(path);
    if (path === "/cli/create-session") {
      assert.equal(body.code_challenge_method, "S256");
      return answer({
        id: "cli",
        code: "ABC-123",
        status: "pending",
        code_challenge_method: "S256",
        expiresAt: new Date(Date.now() + 900000).toISOString(),
      });
    }
    if (path === "/cli/get-session")
      return answer({
        id: "cli",
        code: "ABC-123",
        status: "linked",
        api_key: service.pass,
      });
    const person = req.headers["x-user-api-key"];
    const project =
      service.keys.get(req.headers["x-api-key"]) ??
      (person === service.pass ? "person" : undefined);
    if (!project)
      return answer(
        { error: { message: "Invalid API key", status: 401 } },
        401,
      );
    if (path === "/org/list")
      return answer({ organizations: [{ id: service.org, name: "Home" }] });
    if (path === "/org/consumer/project/resolve")
      return answer({
        org_id: service.org,
        project_nano_id: "proj_" + service.org,
        consumer_user_id: "user_" + service.org,
      });
    if (path === "/tool_router/session") {
      const id = "trs_" + ++made;
      sessions.set(id, body);
      return answer({ session_id: id, config: { user_id: body.user_id } });
    }
    const [, session, op] =
      /^\/tool_router\/session\/(\w+)\/(\w+)$/.exec(path) ?? [];
    if (op === "link") {
      const id = "ca_" + ++made;
      service.accounts.set(id, {
        id,
        project,
        toolkit: { slug: body.toolkit },
        user_id: sessions.get(session).user_id,
        status: "INITIATED",
        // Never needed, so it must never show up anywhere.
        state: { val: { access_token: "provider-pass-" + id } },
      });
      return answer({
        redirect_url: "https://connect.composio.dev/link/" + id,
        connected_account_id: id,
      });
    }
    if (op === "execute") {
      const { tool_slug, account, arguments: args } = body;
      const allowed = sessions.get(session);
      const app = service.accounts.get(account);
      // One account and one action each time, and nothing of Composio's own.
      assert.deepEqual(Object.values(allowed.connected_accounts), [[account]]);
      assert.deepEqual(Object.values(allowed.tools), [{ enable: [tool_slug] }]);
      assert.equal(allowed.proxy_execute.enable, false);
      assert.equal(allowed.user_id, app.user_id);
      if (tool_slug !== "GMAIL_GET_PROFILE")
        service.ran.push({ slug: tool_slug, account, args });
      const instead =
        tool_slug !== "GMAIL_GET_PROFILE" && service.next.length
          ? service.next.shift()
          : undefined;
      if (instead === "hang") return;
      if (instead === "drop") return req.socket.destroy();
      if (instead === "junk") return res.end("<html>");
      if (instead?.status)
        return answer(instead.body ?? {}, instead.status, instead.headers);
      if (instead && instead !== "late") return answer(instead);
      if (app.status !== "ACTIVE")
        return answer(
          { error: { message: "Connected account is expired", status: 400 } },
          400,
        );
      try {
        const data = behind.run(tool_slug, args);
        if (instead === "late") return req.socket.destroy();
        return answer({
          result_type: "completed",
          data,
          error: null,
          log_id: "log",
        });
      } catch (e) {
        if (!(e instanceof No)) service.problem ??= e;
        return answer(failed(e.message));
      }
    }
    if (path === "/connected_accounts")
      return answer({
        items: [...service.accounts.values()].filter(
          (a) =>
            a.project === project &&
            a.toolkit.slug === url.searchParams.get("toolkit_slugs") &&
            a.status === url.searchParams.get("statuses"),
        ),
      });
    const one = service.accounts.get(path.split("/").pop());
    return one && one.project === project
      ? answer(one)
      : answer({ error: { message: "Not found", status: 404 } }, 404);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  service.port = server.address().port;
  service.close = () => {
    server.close();
    server.closeAllConnections();
  };
  return service;
}
