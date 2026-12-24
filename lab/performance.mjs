// Measures a disposable workspace the same way each time, so two versions of
// Posse can be compared. It checks nothing and has no pass mark.
//   npm run build && node lab/performance.mjs --bots 30 --turns 300 --save before
// Chromium without a window stands in for the Mac web view, so its own numbers
// are useful for comparing versions, not as what a Mac owner will see.
import { chromium } from "playwright";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { database } from "./design-fixture.mjs";

const option = (name, fallback) => {
  const at = process.argv.indexOf("--" + name);
  return at < 0 ? fallback : process.argv[at + 1];
};
const bots = Number(option("bots", 30));
const turns = Number(option("turns", 300));
const save = option("save");
const seconds = Number(option("seconds", 5));
const origin =
  process.env.NATIVE_SMOKE === "1"
    ? "http://127.0.0.1:4328"
    : "http://127.0.0.1:4318";
const run = randomUUID();
const path = ".lab/test-" + run + "/";
let server, worker;

async function start() {
  const began = performance.now();
  server = spawn(process.execPath, ["--import", "tsx", "controller/main.ts"], {
    env: {
      ...process.env,
      TEST_WORKSPACE: "1",
      TEST_FIRST_RUN: "1",
      TEST_RUN: run,
    },
    stdio: ["ignore", "pipe", "inherit", "ipc"],
  });
  server.once("message", (m) => (worker = m.worker));
  await new Promise((ok, fail) => {
    server.stdout.on("data", (d) => String(d).includes("Ready.") && ok());
    server.once("exit", () => fail(Error("Controller exited")));
  });
  return performance.now() - began;
}
async function stop() {
  if (!server || server.exitCode !== null || server.signalCode) return;
  const exit = once(server, "exit");
  server.kill();
  await exit;
}
const request = (route, body) =>
  fetch(origin + route, {
    method: "POST",
    headers: {
      authorization: "Bearer " + readFileSync(path + "owner", "utf8"),
    },
    body: JSON.stringify({ generation: 0, ...body }),
  });

// CPU seconds and memory for every process that belongs to this run.
function processes(browserPid) {
  const rows = execFileSync(
    "/bin/ps",
    ["-axww", "-o", "pid=,ppid=,time=,rss=,command="],
    {
      encoding: "utf8",
      maxBuffer: 1 << 26,
    },
  )
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+([\d:.]+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter(Boolean)
    .map(([, pid, parent, time, rss, command]) => ({
      pid: Number(pid),
      parent: Number(parent),
      cpu: time.split(":").reduce((sum, part) => sum * 60 + Number(part), 0),
      mb: Number(rss) / 1024,
      command,
    }));
  const total = {};
  const add = (name, row) => {
    total[name] ??= { cpu: {}, mb: 0 };
    total[name].cpu[row.pid] = row.cpu;
    total[name].mb += row.mb;
  };
  const under = (root) => {
    const found = rows.filter((r) => r.pid === root);
    for (const r of found)
      found.push(...rows.filter((c) => c.parent === r.pid));
    return found;
  };
  for (const row of under(server.pid))
    add(
      row.pid === worker
        ? "controller"
        : /postgres/.test(row.command)
          ? "database"
          : "other",
      row,
    );
  for (const row of under(browserPid))
    add(
      row.command.includes("--type=renderer")
        ? "page"
        : row.command.includes("--type=gpu")
          ? "drawing"
          : "browser",
      row,
    );
  return total;
}
const middle = (list) => {
  const sorted = [...list].sort((a, b) => a - b);
  const pick = (share) =>
    Math.round(
      sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] *
        10,
    ) / 10;
  return { n: sorted.length, median: pick(0.5), p95: pick(0.95), max: pick(1) };
};

const results = { bots, turns, seconds };
const browserServer = await chromium.launchServer();
const browser = await chromium.connect(browserServer.wsEndpoint());
try {
  results.firstStart = Math.round(await start());
  const ids = ["main"];
  for (let i = 1; i < bots; i++) {
    const made = await request("/bots", {
      op: "create",
      name: "Helper " + String(i).padStart(2, "0"),
      category: ["Planning", "Studio", "Home"][i % 3],
      engine: "codex",
      avatar: [1, 2, 6, 7, 8, 9, 10, 12, 16, 17, 18, 19, 20, 21][i % 14],
    });
    if (made.status !== 201) throw Error("Couldn’t add a bot: " + made.status);
    ids.push((await made.json()).id);
  }
  let db = await database(path);
  await request("/bots", { op: "welcomed" });
  // The first two chats are long. The rest hold six exchanges.
  const answer = (n) =>
    `Here is part ${n}.\n\n**What changed**\n\n- The first draft is ready.\n- Two notes still need an owner.\n\n| Step | State |\n|---|---|\n| Draft | Done |\n| Review | Waiting |\n\nI’d look at the [checklist](https://example.com/${n}) next. \`part-${n}\``;
  for (const [i, id] of ids.entries()) {
    const count = i < 2 ? turns : 6;
    await db.query(
      `WITH made AS (
         INSERT INTO runs(id,conversation,prompt,status,seen_status,auth,model,created,changed)
         SELECT gen_random_uuid(),$1,'Question '||n,'done','done','none','qwen-0.5b',at,at
         FROM (SELECT n,now()-interval '9 days'+n*interval '20 minutes' AS at FROM generate_series(1,$2::int) n) s
         RETURNING id,prompt,created)
       INSERT INTO events(run,kind,value)
       SELECT id,kind,CASE kind WHEN 'user' THEN prompt WHEN 'text' THEN replace($3,'%n',split_part(prompt,' ',2)) ELSE 'completed' END
       FROM made CROSS JOIN (VALUES(1,'user'),(2,'text'),(3,'done')) k(o,kind) ORDER BY created,o`,
      [id, count, answer("%n")],
    );
  }
  await db.end();
  await stop();
  const starts = [];
  for (let i = 0; i < 3; i++) {
    if (i) await stop();
    starts.push(await start());
  }
  results.controllerStart = middle(starts);

  const page = await browser.newPage({
    viewport: { width: 1220, height: 860 },
  });
  page.on("pageerror", (e) => console.error(e.message));
  let calls = 0;
  page.on("request", () => calls++);
  await page.addInitScript(() => {
    let hidden = false;
    Object.defineProperty(document, "hidden", { get: () => hidden });
    Object.defineProperty(document, "visibilityState", {
      get: () => (hidden ? "hidden" : "visible"),
    });
    window.conceal = (value) => {
      hidden = value;
      document.dispatchEvent(new Event("visibilitychange"));
    };
  });
  const loads = [];
  const ready = (text) =>
    page.waitForFunction(
      (text) =>
        document.querySelector(".composer .model-chip") &&
        [...document.querySelectorAll(".turn .mine")]
          .at(-1)
          ?.textContent.trim() === text,
      text,
      { polling: 16 },
    );
  await page.goto(pathToFileURL(path + "open.html").href);
  await ready("Question " + turns);
  for (let i = 0; i < 5; i++) {
    const began = performance.now();
    await page.reload();
    await ready("Question " + turns);
    loads.push(performance.now() - began);
  }
  results.pageUsable = middle(loads);

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const metrics = async () =>
    Object.fromEntries(
      (await cdp.send("Performance.getMetrics")).metrics.map((m) => [
        m.name,
        m.value,
      ]),
    );
  db = await database(path);
  const commits = async () =>
    Number(
      (
        await db.query(
          "SELECT sum(xact_commit+xact_rollback) AS n FROM pg_stat_database WHERE datname='postgres'",
        )
      ).rows[0].n,
    );
  async function sample(length = seconds) {
    const [cpu, page0, tx, net, at] = [
      processes(browserServer.process().pid),
      await metrics(),
      await commits(),
      calls,
      performance.now(),
    ];
    await delay(length * 1000);
    const spent = (performance.now() - at) / 1000;
    const [cpu1, page1, tx1] = [
      processes(browserServer.process().pid),
      await metrics(),
      await commits(),
    ];
    const per = (n) => Math.round((n / spent) * 1000) / 10;
    return {
      cpuPercent: Object.fromEntries(
        Object.entries(cpu1).map(([k, v]) => [
          k,
          // A process that ended in between would count as negative work.
          per(
            Object.entries(v.cpu).reduce(
              (sum, [pid, n]) => sum + n - (cpu[k]?.cpu[pid] ?? 0),
              0,
            ),
          ),
        ]),
      ),
      memoryMB: Object.fromEntries(
        Object.entries(cpu1).map(([k, v]) => [k, Math.round(v.mb)]),
      ),
      mainThreadPercent: per(page1.TaskDuration - page0.TaskDuration),
      scriptPercent: per(page1.ScriptDuration - page0.ScriptDuration),
      stylePerSecond: Math.round(
        (page1.RecalcStyleCount - page0.RecalcStyleCount) / spent,
      ),
      heapMB: Math.round(page1.JSHeapUsedSize / 1e6),
      requestsPerMinute: Math.round(((calls - net) / spent) * 60),
      transactionsPerSecond: Math.round(((tx1 - tx) / spent) * 10) / 10,
    };
  }
  await delay(2500);
  results.idle = [await sample(), await sample()];
  await page.evaluate(() => window.conceal(true));
  await delay(1000);
  results.hidden = [await sample(), await sample()];
  await page.evaluate(() => window.conceal(false));
  await delay(500);

  // One key press, from the event until the page is laid out again.
  results.keystroke = middle(
    await page.evaluate(async () => {
      const field = document.querySelector(".composer textarea");
      const set = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      ).set;
      const times = [];
      field.focus();
      for (let i = 0; i < 40; i++) {
        await new Promise(requestAnimationFrame);
        const at = performance.now();
        set.call(field, "word ".repeat(i + 1).trim());
        field.dispatchEvent(new Event("input", { bubbles: true }));
        await null;
        field.getBoundingClientRect();
        times.push(performance.now() - at);
      }
      set.call(field, "");
      field.dispatchEvent(new Event("input", { bubbles: true }));
      return times;
    }),
  );

  // From the click until the other chat shows its newest message. Anything
  // drawn before that which is neither chat counts as a blank moment.
  const visit = (index, text) =>
    page.evaluate(
      async ({ index, text }) => {
        const row = [
          document.querySelector(".chief"),
          ...document.querySelectorAll(".roster .row:not(.room-row)"),
        ].find((b) => b.dataset.botName === index);
        const at = performance.now();
        row.click();
        let blank = 0,
          last = at;
        for (;;) {
          await new Promise(requestAnimationFrame);
          const now = performance.now();
          const mine = [...document.querySelectorAll(".turn .mine")].at(-1);
          const title = document.querySelector(".chat-name b")?.textContent;
          if (title === index && mine?.textContent.trim() === text)
            return { total: now - at, blank };
          if (!mine) blank += now - last;
          last = now;
          if (now - at > 8000) throw Error("Never opened " + index);
        }
      },
      { index, text },
    );
  const name = (i) =>
    i ? "Helper " + String(i).padStart(2, "0") : "Chief of Staff";
  const main = await page.locator(".chief").getAttribute("data-bot-name");
  const label = (i) => (i ? name(i) : main);
  const order =
    bots > 3 ? [2, 3, 2, 4, 3, 2, 5, 4, 2, 3] : [2, 0, 2, 0, 2, 0, 2, 0];
  const short = [],
    blank = [];
  for (const i of order) {
    const r = await visit(label(i), "Question " + (i < 2 ? turns : 6));
    short.push(r.total);
    blank.push(r.blank);
    await delay(250);
  }
  const long = [];
  for (const i of [1, 2, 1, 0, 1, 2, 1]) {
    const r = await visit(label(i), "Question " + (i < 2 ? turns : 6));
    if (i === 1) long.push(r.total);
    await delay(250);
  }
  results.switchShort = middle(short);
  results.switchBlank = middle(blank);
  results.switchLong = middle(long);

  // A reply that arrives in 25 parts a second at the end of the long chat.
  await visit(label(0), "Question " + turns);
  await delay(800);
  const reply = randomUUID();
  await db.query(
    "INSERT INTO runs(id,conversation,prompt,status,seen_status,auth,model) VALUES($1,'main','Stream please','running',NULL,'none','qwen-0.5b')",
    [reply],
  );
  await db.query(
    "INSERT INTO events(run,kind,value) VALUES($1,'user','Stream please')",
    [reply],
  );
  let streaming = true;
  const feed = (async () => {
    while (streaming) {
      await db.query(
        "INSERT INTO events(run,kind,value) VALUES($1,'text',$2)",
        [reply, "a few more **words** to read "],
      );
      await delay(40);
    }
  })();
  await delay(600);
  results.streaming = await sample(5);
  streaming = false;
  await feed;
  await db.query("UPDATE runs SET status='done' WHERE id=$1", [reply]);
  await db.query(
    "INSERT INTO events(run,kind,value) VALUES($1,'done','completed')",
    [reply],
  );
  await db.end();
} finally {
  await browser.close();
  await browserServer.close();
  await stop();
  rmSync(path, { recursive: true, force: true });
}
console.log(JSON.stringify(results, null, 1));
if (save) {
  mkdirSync(".lab/performance", { recursive: true });
  writeFileSync(
    `.lab/performance/${save}-${bots}-${turns}.json`,
    JSON.stringify(results, null, 1),
  );
}
