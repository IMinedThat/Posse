// The built window with a controller that only exists inside the page. Nothing
// listens on a port and no request leaves this process, so these checks can
// run beside an open Posse and beside each other.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { apps } from "../controller/app-catalog.ts";

const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};
const origin = "http://posse.invalid";

export const bot = (id, name, more = {}) => ({
  id,
  generation: 1,
  identity_revision: 1,
  name,
  avatar: 25,
  role_label: "",
  color: null,
  category: "Bots",
  engine: "codex",
  auth: "chatgpt",
  model: "",
  remote_model: "gpt-test",
  auto_model: false,
  created: "2026-12-25T09:00:00Z",
  preview: "Ready",
  ...more,
});
export const workspace = (bots, more = {}) => ({
  roster: {
    workspace: "mock",
    revision: 1,
    featured: bots[0]?.id ?? null,
    folders: [...new Set(bots.map((b) => b.category))],
    inactive: [],
    cleanupPending: false,
    bots,
  },
  counts: {
    working: 0,
    review: 0,
    updates: 0,
    current: {},
    activeRuns: {},
    ended: {},
    updated: [],
    approvals: {},
    doing: {},
    through: 1,
  },
  // Rows for a chat's stream, by bot.
  events: {},
  apps: {
    configured: true,
    personal: "Test",
    durable: true,
    accounts: [],
    grants: [],
  },
  ...more,
});
// Runs inside the page, before Posse does.
function controller({ state, workspaceKey }) {
  sessionStorage.setItem("workspace", workspaceKey);
  const mock = (window.mock = {
    ...state,
    // What the page asked for, and what nobody answers here.
    calls: [],
    unknown: [],
    // Paths that fail as if the controller were gone.
    down: false,
    streams: new Map(),
    push(bot, rows) {
      mock.events[bot] = [...(mock.events[bot] ?? []), ...rows];
      for (const send of mock.streams.get(bot) ?? []) send(rows);
    },
  });
  const json = (value, status = 200) =>
    new Response(JSON.stringify(value), {
      status,
      headers: { "content-type": "application/json" },
    });
  const basics = (bot) => {
    const b = mock.roster.bots.find((x) => x.id === bot);
    return b
      ? [
          {
            seq: 1,
            kind: "engine",
            run: "",
            value: JSON.stringify({
              engine: b.engine,
              auth: b.auth,
              remote: b.remote_model,
              model: b.model,
            }),
            options: [],
          },
          {
            seq: 2,
            kind: "identity",
            run: "",
            value: JSON.stringify({
              name: b.name,
              avatar: b.avatar,
              color: b.color,
              instructions: "",
            }),
          },
        ]
      : [];
  };
  window.fetch = async (input, init = {}) => {
    const url = new URL(String(input), location.href);
    const bot = url.searchParams.get("conversation") ?? "";
    let body = {};
    try {
      body = JSON.parse(init.body);
    } catch {}
    mock.calls.push({ path: url.pathname, bot, body });
    if (mock.down) throw TypeError("Load failed");
    if (url.pathname === "/events") {
      const after = Number(url.searchParams.get("after"));
      const encoder = new TextEncoder();
      let send;
      const stream = new ReadableStream({
        start(out) {
          send = (rows) =>
            out.enqueue(
              encoder.encode(
                rows.map((r) => `data: ${JSON.stringify(r)}\n\n`).join(""),
              ),
            );
          send([
            ...[...basics(bot), ...(mock.events[bot] ?? [])].filter(
              (r) => r.seq > after,
            ),
            { kind: "synced" },
          ]);
          if (!mock.streams.has(bot)) mock.streams.set(bot, new Set());
          mock.streams.get(bot).add(send);
          init.signal?.addEventListener("abort", () => {
            mock.streams.get(bot).delete(send);
            try {
              out.error(new DOMException("Aborted", "AbortError"));
            } catch {}
          });
        },
      });
      return new Response(stream, { headers: { "X-Posse-Protocol": "3" } });
    }
    if (url.pathname === "/bots") return json(mock.roster);
    if (url.pathname === "/tasks" && body.op === "counts")
      return json(mock.counts);
    if (url.pathname === "/tasks" && body.op === "list")
      return json({ items: mock.tasks ?? [], more: false });
    if (url.pathname === "/tasks") return json({ changed: 0 });
    if (url.pathname === "/rooms") return json(mock.rooms ?? []);
    if (url.pathname === "/integrations" && body.action === "apps") {
      const answer = await mock.app?.(body, bot);
      return answer instanceof Response ? answer : json(answer ?? mock.apps);
    }
    if (url.pathname === "/integrations")
      return json({ items: [], accounts: [], routes: [], redirect: "" });
    if (url.pathname === "/followups") return json({ items: [] });
    if (url.pathname === "/routines")
      return json({ routines: [], devices: [], notices: [], draft: null });
    if (url.pathname === "/automation")
      return json({ teams: [], count: 0, remaining: 20 });
    if (url.pathname === "/tool-review") return json({ review: null });
    if (url.pathname === "/updates")
      return json({ available: false, state: "idle" });
    // Permissions asks what a bot may use. These windows have no vault.
    if (url.pathname === "/personal-vault" && body.op === "access")
      return json({ exists: false, locked: true, entries: [] });
    if (url.pathname === "/voice") return json({ ready: false });
    mock.unknown.push(url.pathname + " " + (body.op ?? body.action ?? ""));
    return json({ items: [], error: "Not part of this check." }, 404);
  };
}

export async function openPage(browser, state, options = {}) {
  assert(existsSync("dist/index.html"), "Run npm run build first");
  const { width = 1220, height = 800, dark = true, still = false } = options;
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: options.scale,
    colorScheme: dark ? "dark" : "light",
    reducedMotion: still ? "reduce" : "no-preference",
  });
  const page = await context.newPage();
  page.problems = [];
  page.on("pageerror", (e) => page.problems.push(e.message));
  page.setDefaultTimeout(6000);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    const file = join(
      "dist",
      normalize(url.pathname === "/" ? "/index.html" : url.pathname),
    );
    if (url.origin !== origin || !existsSync(file)) return route.abort();
    const body = readFileSync(file);
    return route.fulfill({
      contentType: types[extname(file)] ?? "application/octet-stream",
      body: file.endsWith("index.html")
        ? String(body).replace(
            "<head>",
            '<head><meta name="local-controller" content="3">',
          )
        : body,
    });
  });
  await page.addInitScript(controller, { state, workspaceKey: "mock" });
  if (options.before) await page.addInitScript(options.before);
  // The window starts dark unless someone chose otherwise.
  await page.addInitScript(
    (value) => localStorage.setItem("personal-ai.appearance", value),
    dark ? "Dark" : "Light",
  );
  if (options.preferences)
    await page.addInitScript((value) => {
      localStorage.setItem("anybot.preferences", JSON.stringify(value));
    }, options.preferences);
  await page.goto(origin + "/");
  // So no check ever takes one for the other.
  assert.equal(
    await page.evaluate(() => document.documentElement.dataset.appearance),
    dark ? "dark" : "light",
  );
  return page;
}
export const appOf = (id) => apps.find((a) => a.id === id);

// The same controller, for a page that another web view opens from a file.
export const controllerSource = controller.toString();
