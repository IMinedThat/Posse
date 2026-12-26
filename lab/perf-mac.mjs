// What Posse costs a Mac: a throwaway workspace with its real controller and
// database, opened in the web view that the Mac app uses. The window is never
// on screen, the ports are free ones, and everything in the chats is made up.
// It measures and has no pass mark. docs/mac-performance.md explains the numbers.
//   npm run build && node lab/perf-mac.mjs [--only idle,faces-12] [--save name]
//   --bots 14 --turns 300 --seconds 5 --times 3
// These switches try out a change inside the measurement and leave Posse alone:
//   --no-blinks              faces that rest never blink
//   --css "…"                a rule before it goes into a stylesheet
//   --slower 700=5000        a controller timer of 700 ms runs every 5000 ms
//   npx vite build --minify false && node lab/perf-mac.mjs --profile --only stream-long
// --profile uses Chromium instead, because only that says which code ran.
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { cpus, loadavg } from "node:os";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";

const option = (name, fallback) => {
  const at = process.argv.indexOf("--" + name);
  return at < 0 ? fallback : process.argv[at + 1];
};
const count = Number(option("bots", 14)),
  turns = Number(option("turns", 300)),
  seconds = Number(option("seconds", 5)),
  times = Number(option("times", 3)),
  only = option("only")?.split(","),
  save = option("save"),
  profiling = process.argv.includes("--profile");
const out = ".lab/perf/";
if (!existsSync("dist/index.html")) throw Error("Run npm run build first");
mkdirSync(out, { recursive: true });

const middle = (list) => list.toSorted((a, b) => a - b)[list.length >> 1];
const round = (n, by = 10) => Math.round(n * by) / by;
async function free() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}

// --- The workspace -----------------------------------------------------------
const run = randomUUID(),
  path = `.lab/test-${run}/`;
const [web, data] = [await free(), await free()];
let server, worker, db;
async function start() {
  server = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      "--import",
      "./lab/perf-ports.mjs",
      "controller/main.ts",
    ],
    {
      env: {
        ...process.env,
        TEST_WORKSPACE: "1",
        TEST_FIRST_RUN: "1",
        TEST_RUN: run,
        NATIVE_SMOKE: "0",
        PERF_WEB: String(web),
        PERF_DATA: String(data),
        PERF_SLOWER: option("slower", ""),
      },
      stdio: ["ignore", "pipe", "inherit", "ipc"],
    },
  );
  server.once("message", (m) => (worker = m.worker));
  await new Promise((ok, fail) => {
    server.stdout.on("data", (d) => String(d).includes("Ready.") && ok());
    server.once("exit", () => fail(Error("The controller stopped")));
  });
}
async function stop() {
  await db?.end().catch(() => {});
  if (!server || server.exitCode !== null || server.signalCode) return;
  const exit = once(server, "exit");
  server.kill();
  await exit;
}
const owner = () => readFileSync(path + "owner", "utf8");
const request = (route, body) =>
  fetch(`http://127.0.0.1:${web}${route}`, {
    method: "POST",
    headers: { authorization: "Bearer " + owner() },
    body: JSON.stringify({ generation: 0, ...body }),
  });
const ids = ["main"];
const answer = `Here is part %n.\n\n**What changed**\n\n- The first draft is ready.\n- Two notes still need an owner.\n\n| Step | State |\n|---|---|\n| Draft | Done |\n| Review | Waiting |\n\nI’d look at the [checklist](https://example.com/%n) next. \`part-%n\` ${"Some more words to read here. ".repeat(6)}`;
async function seed() {
  for (let i = 1; i < count; i++) {
    const made = await request("/bots", {
      op: "create",
      name: "Helper " + String(i).padStart(2, "0"),
      category: "Bots",
      engine: "codex",
      avatar: [1, 2, 10, 6, 7, 12, 8, 9, 16, 19, 20, 17, 21, 22][i % 14],
    });
    if (made.status !== 201) throw Error("Couldn’t add a bot: " + made.status);
    ids.push((await made.json()).id);
  }
  await request("/bots", { op: "welcomed" });
  db = new pg.Client({
    host: "127.0.0.1",
    port: data,
    user: "postgres",
    database: "postgres",
    password: readFileSync(path + "password", "utf8"),
  });
  db.on("error", () => {});
  await db.connect();
  // The second chat is long.
  for (const [i, id] of ids.entries())
    await db.query(
      `WITH made AS (
         INSERT INTO runs(id,conversation,prompt,status,seen_status,auth,model,created,changed)
         SELECT gen_random_uuid(),$1,'Question '||n,'done','done','none','qwen-0.5b',at,at
         FROM (SELECT n,now()-interval '9 days'+n*interval '20 minutes' AS at FROM generate_series(1,$2::int) n) s
         RETURNING id,prompt,created)
       INSERT INTO events(run,kind,value)
       SELECT id,kind,CASE kind WHEN 'user' THEN prompt WHEN 'text' THEN replace($3,'%n',split_part(prompt,' ',2)) ELSE 'completed' END
       FROM made CROSS JOIN (VALUES(1,'user'),(2,'text'),(3,'done')) k(o,kind) ORDER BY created,o`,
      [id, i === 1 ? turns : 6, answer],
    );
}
const name = (i) => "Helper " + String(i).padStart(2, "0");
// Replies that never end by themselves. No model is behind them.
const going = [];
async function work(id, already = "") {
  const one = randomUUID();
  going.push(one);
  await db.query(
    "INSERT INTO runs(id,conversation,prompt,status,auth,model) VALUES($1,$2,'Go on','running','none','qwen-0.5b')",
    [one, id],
  );
  await db.query(
    "INSERT INTO events(run,kind,value) VALUES($1,'user','Go on')",
    [one],
  );
  if (already)
    await db.query("INSERT INTO events(run,kind,value) VALUES($1,'text',$2)", [
      one,
      already,
    ]);
  return one;
}
let writing = [];
// 25 parts a second, about 700 characters.
function write(one) {
  const state = { on: true };
  writing.push(state);
  state.over = (async () => {
    let n = 0;
    while (state.on) {
      await db.query(
        "INSERT INTO events(run,kind,value) VALUES($1,'text',$2)",
        [one, ++n % 25 ? "a few more **words** to read " : "to the end.\n\n"],
      );
      await delay(40);
    }
  })();
}
async function rest() {
  for (const w of writing) w.on = false;
  await Promise.all(writing.map((w) => w.over));
  writing = [];
  await db.query("DELETE FROM events WHERE run=ANY($1::uuid[])", [going]);
  await db.query("DELETE FROM runs WHERE id=ANY($1::uuid[])", [going]);
  going.length = 0;
}
const paragraphs = (chars) =>
  "Several **plain** words in a row, with `code` and more to read.\n\n"
    .repeat(Math.ceil(chars / 66))
    .slice(0, chars);

// --- The window ---------------------------------------------------------------
// Counts what the page starts. Runs before Posse does.
const before = `(() => {
  const perf = (window.perf = { fired: {}, calls: {}, commits: 0, drowsy: false });
  const mark = (key) => (perf.fired[key] = (perf.fired[key] ?? 0) + 1);
  const { setTimeout: wait, setInterval: every, requestAnimationFrame: draw, fetch: ask } = window;
  window.setTimeout = (run, ms = 0, ...more) => {
    // Bots with nothing to do doze off after three minutes.
    if (ms === 180000 && perf.drowsy) ms = 50;
    // Only the beat that picks who blinks waits this long, never a whole number.
    if (${process.argv.includes("--no-blinks")} && ms > 2000 && ms < 3600 && ms % 1) return 0;
    return wait(typeof run !== "function" ? run : (...x) => (mark(ms < 50 ? "timeout under 50" : ms < 1000 ? "timeout under 1000" : "timeout longer"), run(...x)), ms, ...more);
  };
  window.setInterval = (run, ms, ...more) => every((...x) => (mark("interval " + ms), run(...x)), ms, ...more);
  window.requestAnimationFrame = (run) => draw((t) => (mark("frame"), run(t)));
  perf.draw = draw.bind(window);
  window.fetch = (to, init) => {
    let op = "";
    try { const b = JSON.parse(init.body); op = b.op ?? b.action ?? ""; } catch {}
    const key = String(to).split("?")[0] + " " + op;
    perf.calls[key] = (perf.calls[key] ?? 0) + 1;
    return ask.call(window, to, init);
  };
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { supportsFiber: true, inject: () => 1,
    onCommitFiberRoot: () => void perf.commits++, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {} };
})();`;
const link = () => `http://127.0.0.1:${web}/#${owner()}`;
async function mac() {
  const program = out + "view";
  if (
    !existsSync(program) ||
    statSync(program).mtimeMs < statSync("lab/perf-view.swift").mtimeMs
  )
    execFileSync("swiftc", ["-O", "lab/perf-view.swift", "-o", program]);
  writeFileSync(out + "before.js", before);
  const child = spawn(program, [out + "before.js"], {
    stdio: ["pipe", "pipe", "ignore"],
  });
  const waiting = [];
  createInterface({ input: child.stdout }).on("line", (line) => {
    const { value, error } = JSON.parse(line);
    const [ok, fail] = waiting.shift();
    if (error) fail(Error(error));
    else ok(value);
  });
  child.once("exit", () => {
    for (const [, fail] of waiting) fail(Error("The web view closed"));
  });
  const send = (command) =>
    new Promise((ok, fail) => {
      waiting.push([ok, fail]);
      child.stdin.write(JSON.stringify(command) + "\n");
    });
  return {
    js: (js) => send({ js }),
    open: (open) => send({ open }),
    visible: (visible) => send({ visible }),
    usage: (pids) => send({ usage: pids }),
    close: async () => {
      const exit = once(child, "exit");
      child.stdin.end();
      await exit;
    },
  };
}
async function chrome() {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: 1220, height: 860 },
  });
  await page.addInitScript(before);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("Profiler.enable");
  return {
    js: (js) => page.evaluate(`(async () => {${js}})()`),
    open: (open) => page.goto(open),
    // Headless Chromium can't be covered, so its scenes stay visible.
    visible: async () => {},
    cdp,
    close: () => browser.close(),
  };
}
let view;
const until = async (js, what) => {
  for (let i = 0; i < 150; i++) {
    if (await view.js(`return !!(${js})`).catch(() => false)) return;
    await delay(100);
  }
  throw Error("Never seen: " + what);
};
async function openChat(i, last) {
  // The main bot has a card of its own at the top.
  const row = i ? `[data-bot-name="${name(i)}"]` : ".chief";
  await until(`document.querySelector('${row}')`, row);
  await view.js(`document.querySelector('${row}').click()`);
  await until(
    `[...document.querySelectorAll(".turn .mine")].at(-1)?.textContent.trim() === ${JSON.stringify(last)}`,
    last + " in chat " + i,
  );
}

// --- The scenes ----------------------------------------------------------------
const scenes = {
  // Nobody has the window open. What the background costs by itself.
  closed: { closed: true },
  idle: {},
  "idle-long": { chat: 1 },
  hidden: { hidden: true },
  dozing: { drowsy: true },
  "faces-1": { faces: 1 },
  "faces-6": { faces: 6 },
  "faces-12": { faces: 12 },
  "faces-12-hidden": { faces: 12, hidden: true },
  // A reply that is just beginning, and one that is already long.
  stream: { stream: 1 },
  "stream-20k": { stream: 20_000 },
  "stream-60k": { stream: 60_000 },
  "stream-long-chat": { stream: 1, chat: 1 },
  "stream-hidden": { stream: 1, hidden: true },
  "stream-20k-hidden": { stream: 20_000, hidden: true },
  // Twelve at work, one writes in the open chat and one somewhere else.
  busy: { faces: 12, stream: 1, elsewhere: true },
};
function family(root) {
  const rows = execFileSync("/bin/ps", ["-axww", "-o", "pid=,ppid=,comm="], {
    encoding: "utf8",
    maxBuffer: 1 << 26,
  })
    .split("\n")
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l))
    .filter(Boolean)
    .map(([, pid, parent, command]) => ({
      pid: Number(pid),
      parent: Number(parent),
      command,
    }));
  // Only this run's own processes, found from the one started above.
  const found = rows.filter((r) => r.pid === root);
  for (const r of found) found.push(...rows.filter((c) => c.parent === r.pid));
  return found;
}
// The controller has a parent that waits for it, and the tool that reads its
// TypeScript keeps a helper beside each of the two.
const groupOf = ({ pid, command }) =>
  pid === worker
    ? "controller"
    : /postgres/.test(command)
      ? "database"
      : /esbuild/.test(command)
        ? "esbuild"
        : "starter";
async function asked() {
  const file = `${path}asked-${worker}.json`;
  rmSync(file, { force: true });
  process.kill(worker, "SIGUSR2");
  for (let i = 0; i < 50; i++) {
    await delay(20);
    try {
      return JSON.parse(readFileSync(file, "utf8"));
    } catch {}
  }
  return {};
}
const machine = () =>
  cpus().reduce(
    (sum, { times: t }) => ({
      busy: sum.busy + t.user + t.sys + t.nice,
      all: sum.all + t.user + t.sys + t.nice + t.idle,
    }),
    { busy: 0, all: 0 },
  );
const page = () =>
  view
    .js(
      `return { ...window.perf, fired: {...perf.fired}, calls: {...perf.calls}, nodes: document.getElementsByTagName("*").length }`,
    )
    .catch(() => null);
const difference = (a = {}, b = {}, by) =>
  Object.fromEntries(
    Object.entries(b)
      .map(([k, n]) => [k, round((n - (a[k] ?? 0)) / by, 100)])
      .filter(([, n]) => n > 0)
      .sort((x, y) => y[1] - x[1]),
  );
async function sample() {
  const members = family(server.pid);
  const pids = members.map((m) => m.pid);
  const [a, machine0] = [await view.usage(pids), machine()];
  await delay(seconds * 1000);
  const [b, machine1] = [await view.usage(pids), machine()];
  const spent = b.at - a.at;
  const groups = {};
  const add = (group, was, is) => {
    // A process that began or ended in between is left out.
    if (!was || !is) return;
    const g = (groups[group] ??= {
      cpu: 0,
      minstr: 0,
      wakeups: 0,
      interrupts: 0,
      mW: 0,
      mb: 0,
    });
    g.cpu += ((is.cpu - was.cpu) / spent) * 100;
    g.minstr += (is.instructions - was.instructions) / spent / 1e6;
    g.wakeups += (is.wakeups - was.wakeups) / spent;
    g.interrupts += (is.interrupts - was.interrupts) / spent;
    g.mW += ((is.energy - was.energy) / spent) * 1000;
    g.mb += is.mb;
  };
  for (const part of ["page", "drawing", "network", "host"])
    add(part, a[part], b[part]);
  for (const m of members) add(groupOf(m), a[m.pid], b[m.pid]);
  const total = { cpu: 0, minstr: 0, wakeups: 0, interrupts: 0, mW: 0, mb: 0 };
  for (const [group, g] of Object.entries(groups))
    // The host stands in for the app's own process, which does much the same.
    for (const k in total) if (group !== "host") total[k] += g[k];
  return {
    ...groups,
    total,
    // How busy the whole Mac was. Other work makes the numbers less certain.
    machine:
      ((machine1.busy - machine0.busy) / (machine1.all - machine0.all)) * 100,
  };
}
async function prepare(scene) {
  // A new web view each time, so no scene pays for the one before it.
  await view?.close();
  view = await (profiling ? chrome() : mac());
  await view.open("about:blank");
  if (scene.closed) return void (await delay(1500));
  for (const id of ids.slice(2, 2 + (scene.faces ?? 0))) await work(id);
  await view.open(link());
  const chat = scene.chat ?? 0;
  await until("window.perf && document.querySelector('.composer')", "the chat");
  await openChat(chat, "Question " + (chat === 1 ? turns : 6));
  if (scene.stream) {
    const already = scene.stream > 1 ? paragraphs(scene.stream) : "";
    const one = await work(ids[chat], already);
    write(one);
  }
  if (scene.elsewhere) write(going[0]);
  if (option("css"))
    await view.js(
      `document.head.append(Object.assign(document.createElement("style"), { textContent: ${JSON.stringify(option("css"))} }))`,
    );
  if (scene.drowsy) {
    await view.js(
      `perf.drowsy = true; dispatchEvent(new KeyboardEvent("keydown", { key: "Shift" }))`,
    );
    await until(
      `document.querySelector('.row .face[data-mood="asleep"]')`,
      "a bot asleep",
    );
  }
  if (scene.faces)
    await until(
      `document.querySelectorAll(".row .face[data-busy]").length >= ${Math.min(scene.faces, 9)}`,
      "faces at work",
    );
  if (scene.hidden) {
    await view.visible(false);
    await until("document.hidden", "a hidden page");
  }
  // Faces settle, and the first answers arrive.
  await delay(Number(option("settle", 2500)));
}
async function measure(scene) {
  await prepare(scene);
  const [questions, page0, at] = [
    await asked(),
    await page(),
    performance.now(),
  ];
  const runs = [];
  for (let i = 0; i < times; i++) runs.push(await sample());
  const spent = (performance.now() - at) / 1000;
  const [questions1, page1] = [await asked(), await page()];
  await rest();
  const result = {};
  for (const group of Object.keys(runs[0])) {
    if (group === "machine") continue;
    const all = (k) => runs.map((r) => r[group]?.[k] ?? 0);
    result[group] = Object.fromEntries(
      Object.keys(runs[0][group]).map((k) => [k, round(middle(all(k)))]),
    );
    result[group].range = [
      round(Math.min(...all("cpu"))),
      round(Math.max(...all("cpu"))),
    ];
  }
  const queries = difference(questions, questions1, spent);
  return {
    ...result,
    machine: runs.map((r) => Math.round(r.machine)),
    queries: {
      perSecond: round(Object.values(queries).reduce((a, b) => a + b, 0)),
      top: Object.fromEntries(Object.entries(queries).slice(0, 12)),
    },
    ...(page0?.fired &&
      page1?.fired && {
        page_: {
          nodes: page1.nodes,
          commits: round((page1.commits - page0.commits) / spent, 100),
          fired: difference(page0.fired, page1.fired, spent),
          calls: difference(page0.calls, page1.calls, spent),
        },
      }),
  };
}
// How evenly the page draws. Asking for every frame costs a little by itself,
// so this is never part of the numbers above.
const frames = (step) => `
  const gaps = []; let last;
  const step = ${step};
  for (let i = 0; i < 2400; i++) {
    const now = await new Promise(perf.draw);
    if (last) gaps.push(now - last);
    last = now;
    if (step(i) === false) break;
  }
  const s = gaps.toSorted((a, b) => a - b);
  const at = (x) => Math.round(s[Math.min(s.length - 1, Math.floor(x * s.length))] * 10) / 10;
  return { frames: s.length, median: at(.5), p95: at(.95), p99: at(.99), worst: at(1),
    late: s.filter((x) => x > 25).length, verylate: s.filter((x) => x > 50).length,
    turns: document.querySelectorAll(".turn").length };`;
const pane = `const pane = document.querySelector(".direct article");
  // A reader's scroll begins with the wheel.
  const wheel = () => pane.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: -50 }));`;
const smooth = {
  resting: [{}, "(i) => i < 300"],
  "faces-12": [{ faces: 12 }, "(i) => i < 300"],
  "stream-20k": [{ stream: 20_000 }, "(i) => i < 300"],
  "stream-60k": [{ stream: 60_000 }, "(i) => i < 300"],
  busy: [{ faces: 12, stream: 1, elsewhere: true }, "(i) => i < 300"],
  // From the newest message to the first, with older parts joining on the way.
  "scroll up": [
    { chat: 1 },
    "(i) => { wheel(); pane.scrollTop -= 80; return i < 60 || pane.scrollTop > 0 }",
  ],
  "scroll up while busy": [
    { chat: 1, faces: 12 },
    "(i) => { wheel(); pane.scrollTop -= 80; return i < 60 || pane.scrollTop > 0 }",
  ],
};
async function evenly() {
  const result = {};
  // Some of them: --only frames --frames resting,busy,opening
  const some = option("frames")?.split(",");
  for (const [what, [scene, step]] of Object.entries(smooth)) {
    if (some && !some.includes(what)) continue;
    await prepare(scene);
    result[what] = await view.js(pane + frames(step));
    if (what === "scroll up") {
      // All of it is in the page now.
      result["scroll down, all shown"] = await view.js(
        pane +
          frames(
            "(i) => { pane.scrollTop += 80; return i < 60 || pane.scrollTop + pane.clientHeight < pane.scrollHeight - 2 }",
          ),
      );
      const [use] = [await view.usage([])];
      result["scroll down, all shown"].mb = Math.round(use.page.mb);
    }
    await rest();
  }
  // From a key until everything that follows from it in the page is done, and
  // how many of 120 keys took longer than one frame.
  const typing = {};
  for (const [what, scene] of Object.entries({
    typing: { chat: 1 },
    "typing while busy": {
      chat: 1,
      faces: 12,
      stream: 20_000,
      elsewhere: true,
    },
  })) {
    if (some && !some.includes(what)) continue;
    await prepare(scene);
    typing[what] = await view.js(`
      const box = document.querySelector(".composer textarea");
      const put = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
      const words = "Some ordinary words for a bot to read. ";
      const took = [];
      box.focus();
      for (let i = 0; i < 120; i++) {
        await new Promise((ok) => setTimeout(ok, 35));
        const at = performance.now();
        put.call(box, box.value + words[i % words.length]);
        box.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
        // Whatever the change asks of the layout is part of it.
        box.getBoundingClientRect();
        took.push(performance.now() - at);
      }
      const typed = box.value.length;
      const s = took.toSorted((a, b) => a - b);
      put.call(box, "");
      box.dispatchEvent(new InputEvent("input", { bubbles: true }));
      if (typed !== 120) throw Error("Typed " + typed);
      // WebKit's clock counts whole milliseconds, so only the mean says more.
      return { mean: Math.round(took.reduce((a, b) => a + b) / 1.2) / 100, median: s[60], p95: s[114], worst: s[119], slow: s.filter((x) => x > 17).length };`);
    await rest();
  }
  if (some && !some.includes("opening")) return { frames: result, typing };
  // From the press until the other chat has been drawn.
  await prepare({});
  const visit = async (i) =>
    view.js(`
      const last = "Question ${i === 1 ? turns : 6}", want = ${JSON.stringify(i ? name(i) : "")};
      const row = document.querySelector(want ? '[data-bot-name="' + want + '"]' : ".chief");
      const at = performance.now(); row.click();
      for (;;) {
        const now = await new Promise(perf.draw);
        const title = document.querySelector(".chat-name b")?.textContent;
        if ((!want || title === want) && [...document.querySelectorAll(".turn .mine")].at(-1)?.textContent.trim() === last)
          return performance.now() - at;
        if (now - at > 9000) throw Error("Never opened");
      }`);
  const first = await visit(1);
  const long = [],
    short = [];
  for (let i = 0; i < 6; i++) {
    short.push(await visit(2 + (i % 3)));
    await delay(300);
    long.push(await visit(1));
    await delay(300);
  }
  return {
    frames: result,
    typing,
    opening: {
      "long chat, first time": round(first),
      "long chat again": round(middle(long)),
      "short chat": round(middle(short)),
    },
  };
}
// Which code ran, from Chromium and a build with readable names.
async function profile(scene) {
  await prepare(scene);
  const metrics = async () =>
    Object.fromEntries(
      (await view.cdp.send("Performance.getMetrics")).metrics.map((m) => [
        m.name,
        m.value,
      ]),
    );
  const a = await metrics();
  await view.cdp.send("Profiler.setSamplingInterval", { interval: 200 });
  await view.cdp.send("Profiler.start");
  await delay(seconds * 1000);
  const { profile } = await view.cdp.send("Profiler.stop");
  const b = await metrics();
  await rest();
  const spent = b.Timestamp - a.Timestamp;
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const parents = new Map();
  for (const n of profile.nodes)
    for (const c of n.children ?? []) parents.set(c, n.id);
  const self = {},
    under = {};
  for (const [i, id] of profile.samples.entries()) {
    const ms = profile.timeDeltas[i] / 1000;
    const label = (n) =>
      `${n.callFrame.functionName || "(unnamed)"}:${n.callFrame.lineNumber + 1}`;
    const own = nodes.get(id);
    self[label(own)] = (self[label(own)] ?? 0) + ms;
    const seen = new Set();
    for (let at = id; at; at = parents.get(at)) seen.add(label(nodes.get(at)));
    for (const l of seen) under[l] = (under[l] ?? 0) + ms;
  }
  const top = (all, n) =>
    Object.fromEntries(
      Object.entries(all)
        .filter(([k]) => !/^\((idle|program|root)\)/.test(k))
        .sort((x, y) => y[1] - x[1])
        .slice(0, n)
        .map(([k, ms]) => [k, round(ms / spent / 10, 100)]),
    );
  const share = (k) => round(((b[k] - a[k]) / spent) * 100);
  return {
    percentOfOneCore: {
      main: share("TaskDuration"),
      script: share("ScriptDuration"),
      style: share("RecalcStyleDuration"),
      layout: share("LayoutDuration"),
    },
    perSecond: {
      styles: round((b.RecalcStyleCount - a.RecalcStyleCount) / spent),
      layouts: round((b.LayoutCount - a.LayoutCount) / spent),
    },
    selfPercent: top(self, 16),
    underPercent: top(under, 40),
  };
}

const results = {
  settings: { bots: count, turns, seconds, times, args: process.argv.slice(2) },
  load: loadavg().map((n) => round(n)),
  scenes: {},
};
try {
  await start();
  await seed();
  for (const [what, scene] of Object.entries(scenes)) {
    if (only && !only.includes(what)) continue;
    if (profiling && (scene.closed || scene.hidden)) continue;
    process.stderr.write(what + "\n");
    results.scenes[what] = await (profiling ? profile : measure)(scene);
  }
  if (!profiling && (!only || only.includes("frames"))) {
    process.stderr.write("frames\n");
    Object.assign(results, await evenly());
  }
} finally {
  await rest().catch(() => {});
  await view?.close();
  await stop();
  rmSync(path, { recursive: true, force: true });
}
if (save) writeFileSync(`${out}${save}.json`, JSON.stringify(results, null, 1));
if (profiling) console.log(JSON.stringify(results.scenes, null, 1));
else {
  const table = {};
  for (const [what, r] of Object.entries(results.scenes))
    table[what] = {
      "cpu %": r.total.cpu,
      range: r.total.range.join("–"),
      page: r.page?.cpu,
      drawing: r.drawing?.cpu,
      // Steadier than time while other work runs on this Mac.
      "page Minstr/s": r.page?.minstr,
      controller: r.controller?.cpu,
      database: r.database?.cpu,
      "wakeups/s": r.total.interrupts,
      "CPU mW": r.total.mW,
      "page MB": r.page?.mb,
      "all MB": r.total.mb,
      "queries/s": r.queries.perSecond,
      "Mac busy %": Math.max(...r.machine),
    };
  console.log(`Middle of ${times} × ${seconds} s. 100% is one core.`);
  console.table(table);
  if (results.frames) {
    if (Object.keys(results.frames).length) {
      console.log("Milliseconds between frames");
      console.table(results.frames);
    }
    if (Object.keys(results.typing).length) {
      console.log("Milliseconds for one key");
      console.table(results.typing);
    }
    if (results.opening) console.table({ "ms to open": results.opening });
  }
}
