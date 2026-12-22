import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
if (process.env.TEST_WORKSPACE !== "1" || process.env.CHECK_COMPUTERS !== "1")
  throw Error("Only disposable screens");
const { computer, closeComputers } = await import("../controller/computer.ts");
const bots = ["main", "scout"];
const inspect = () =>
  JSON.parse(
    execFileSync(
      "ssh",
      ["-F", ".lab/lima/trial/ssh.config", "lima-trial", "sudo -n python3 -"],
      {
        encoding: "utf8",
        input: `import glob,os,pwd,json
result=[]
for name in ['main','scout']:
 uid=pwd.getpwnam('pai-test-'+name).pw_uid
 ram=cpu=0
 for d in glob.glob('/proc/[0-9]*'):
  try:
   if os.stat(d).st_uid!=uid: continue
   cpu+=sum(map(int,open(d+'/stat').read().rsplit(')',1)[1].split()[11:13]))
   ram+=sum(int(line.split()[1]) for line in open(d+'/smaps_rollup') if line.startswith('Pss:'))
  except OSError: pass
 result.append([ram/1024,cpu/os.sysconf('SC_CLK_TCK')])
print(json.dumps(result))`,
      },
    ),
  );
async function frame() {
  await Promise.all(
    bots.map(async (bot) =>
      assert.equal((await computer(bot, { op: "frame" })).status, 200),
    ),
  );
}
try {
  const start = performance.now();
  await frame();
  console.log("First two frames ms", Math.round(performance.now() - start));
  let peak = [0, 0];
  for (let i = 0; i < 20; i++) {
    await frame();
    const current = inspect();
    peak = peak.map((x, j) => Math.max(x, current[j][0]));
    await delay(350);
  }
  const before = inspect();
  const t = performance.now();
  await delay(10000);
  const after = inspect();
  console.log({
    peakMiB: peak,
    idleCorePercent: after.map(
      (x, j) => ((x[1] - before[j][1]) * 100000) / (performance.now() - t),
    ),
  });
} finally {
  closeComputers();
}
