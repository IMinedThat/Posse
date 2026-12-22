// macOS process-tree RSS samples. Shared mappings can be counted more than once.
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
const app = spawn(process.execPath, ["controller/desktop.mjs", "--check"], {
  stdio: "inherit",
});
let peak = 0,
  desktop = 0;
const timer = setInterval(() => {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,rss=,comm="], {
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/));
  const children = new Set([app.pid]);
  for (let size = 0; size !== children.size;) {
    size = children.size;
    for (const [pid, parent] of rows)
      if (children.has(+parent)) children.add(+pid);
  }
  let total = 0;
  for (const [pid, , rss, ...command] of rows) {
    if (!children.has(+pid)) continue;
    total += +rss;
    if (command.join(" ").endsWith("personal-ai"))
      desktop = Math.max(desktop, +rss);
  }
  peak = Math.max(peak, total);
}, 250);
const [code] = await once(app, "exit");
clearInterval(timer);
if (code !== 0 || !desktop) throw Error("Desktop measurement failed");
console.log("Peak sampled RSS in MiB", {
  desktop: Math.round(desktop / 1024),
  tree: Math.round(peak / 1024),
});
