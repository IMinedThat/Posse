// What the real Mac window costs while it is out of sight. Nothing appears on
// the screen, so drawing isn't measured. lab/performance.mjs covers an open
// page, in Chromium. Build the window first.
//   node lab/native-usage.mjs --bots 30 [--from ../other-version]
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const option = (name, fallback) => {
  const at = process.argv.indexOf("--" + name);
  return at < 0 ? fallback : process.argv[at + 1];
};
const bots = Number(option("bots", 3));
const from = resolve(option("from", "."));
const run = randomUUID();
const dir = from + "/.lab/test-" + run;
const table = () =>
  execFileSync("/bin/ps", ["-axo", "pid=,ppid=,command="], {
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .map(([, pid, parent, command]) => ({ pid, parent, command }));
const web = () => table().filter((p) => p.command.includes("com.apple.WebKit"));
const before = new Set(web().map((p) => p.pid));
const server = spawn(
  process.execPath,
  ["--import", "tsx", "controller/main.ts"],
  {
    cwd: from,
    env: {
      ...process.env,
      PERSONAL_AI_DATABASE: "embedded",
      TEST_WORKSPACE: "1",
      TEST_FIRST_RUN: "1",
      NATIVE_SMOKE: "1",
      TEST_RUN: run,
    },
    stdio: ["ignore", "pipe", "inherit"],
  },
);
let window;
try {
  await new Promise((ok, fail) => {
    server.stdout.on("data", (d) => String(d).includes("Ready.") && ok());
    server.once("exit", () => fail(Error("Controller exited")));
  });
  const owner = readFileSync(dir + "/owner", "utf8");
  const post = (route, body) =>
    fetch("http://127.0.0.1:4328" + route, {
      method: "POST",
      headers: { authorization: "Bearer " + owner },
      body: JSON.stringify(body),
    });
  for (let i = 1; i < bots; i++) {
    const { status } = await post("/bots", {
      op: "create",
      name: "Helper " + i,
      category: ["Planning", "Studio", "Home"][i % 3],
      engine: "codex",
      avatar: [1, 2, 6, 7, 8, 9, 10, 12][i % 8],
    });
    if (status !== 201) throw Error("Couldn’t add a bot: " + status);
  }
  await post("/bots", { op: "welcomed" });
  window = spawn("src-tauri/target/debug/personal-ai", [], {
    env: { ...process.env, DESKTOP_CHECK: "1", DESKTOP_MEASURE: "1" },
    stdio: ["pipe", "inherit", "inherit"],
  });
  window.stdin.end(owner);
  await delay(12000);
  if (window.exitCode !== null) throw Error("The window closed");
  const all = table();
  const family = new Set([String(server.pid)]);
  for (let grown = true; grown;) {
    const more = all.filter((p) => family.has(p.parent) && !family.has(p.pid));
    more.forEach((p) => family.add(p.pid));
    grown = more.length > 0;
  }
  const kind = {};
  for (const p of all) {
    if (family.has(p.pid))
      kind[p.pid] = /postgres/.test(p.command) ? "database" : "service";
    else if (p.pid === String(window.pid)) kind[p.pid] = "window";
    // macOS starts these itself, so only their timing tells whose they are.
    else if (p.command.includes("com.apple.WebKit") && !before.has(p.pid))
      kind[p.pid] = p.command.includes("WebContent") ? "page" : "page helpers";
  }
  const samples = JSON.parse(
    execFileSync("/usr/bin/python3", [
      "lab/usage.py",
      "5",
      "6",
      ...Object.keys(kind),
    ]),
  );
  const sum = (sample, name, only) =>
    Object.entries(sample)
      .filter(([pid]) => !only || kind[pid] === only)
      .reduce((total, [, use]) => total + use[name], 0);
  const middle = (values) => {
    const s = values.sort((a, b) => a - b);
    const round = (n) => Math.round(n * 10) / 10;
    return `${round((s[2] + s[3]) / 2)} (${round(s[0])}–${round(s.at(-1))})`;
  };
  const rows = {};
  for (const part of [...new Set(Object.values(kind)), undefined])
    rows[part ?? "together"] = Object.fromEntries(
      [
        ["processor %", "cpu"],
        ["memory MB", "memory"],
        ["wakeups/s", "wakeups"],
        ["processor mW, estimated", "milliwatts"],
      ].map(([label, name]) => [
        label,
        middle(samples.map((s) => sum(s, name, part))),
      ]),
    );
  console.log(
    `${bots} bots, hidden Mac window, six samples of 5 s, median (range)`,
  );
  console.table(rows);
} finally {
  window?.kill();
  if (server.exitCode === null) {
    const gone = once(server, "exit");
    server.kill();
    await gone;
  }
  rmSync(dir, { recursive: true, force: true });
}
