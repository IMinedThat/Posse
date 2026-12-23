import { beforeRosterUpgrade } from "./snapshot.mjs";
import EmbeddedPostgres from "embedded-postgres";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { fork, execFileSync } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { connection, root } from "./workspace.ts";

const databaseDir = root + "/postgres";
// Keep the embedded cluster under a separate owner so a worker crash
// cannot strand it. The library's signal hook also calls stop().
let drain: undefined | (() => Promise<void>);
class WorkspacePostgres extends EmbeddedPostgres {
  closing?: Promise<void>;
  override stop() {
    return (this.closing ??= (async () => {
      try {
        await drain?.();
      } finally {
        await super.stop();
      }
    })());
  }
}
// A workspace that was just quit may still be closing its database. A force
// quit can leave one running without an owner, which would block every later
// start. Wait for the first and close the second.
async function closePrevious() {
  const file = databaseDir + "/postmaster.pid";
  if (!existsSync(file)) return;
  const pid = Number(readFileSync(file, "utf8").split("\n")[0]);
  if (!Number.isSafeInteger(pid) || pid < 2) return;
  const parent = () => {
    try {
      const line = execFileSync(
        "/bin/ps",
        ["-ww", "-o", "ppid=,command=", "-p", String(pid)],
        { encoding: "utf8" },
      ).trim();
      return line.includes(" -D " + databaseDir + " ") ? parseInt(line) : 0;
    } catch {
      return 0; // ps exits with 1 once the process is gone.
    }
  };
  let asked = false;
  for (let i = 0; i < 100; i++) {
    const owner = parent();
    if (!owner) return;
    if (owner === 1 && !asked) {
      asked = true;
      process.kill(pid, "SIGINT");
    }
    await delay(100);
  }
  throw Error(
    "This workspace is still open. Quit it, or restart this computer.",
  );
}
await closePrevious();
const postgres = new WorkspacePostgres({
  ...connection,
  databaseDir,
  authMethod: "scram-sha-256",
  postgresFlags: ["-h", "127.0.0.1", "-k", ""],
  onLog: () => {},
});
if (!existsSync(databaseDir + "/PG_VERSION")) await postgres.initialise();
else if (
  process.env.TEST_WORKSPACE !== "1" &&
  process.env.PERSONAL_AI_DATA &&
  !existsSync(root + "/desktop-040-installed")
)
  beforeRosterUpgrade(root);
await postgres.start();

try {
  const recover = process.env.POSSE_RECOVER === "1";
  let failures: number[] = [];
  for (;;) {
    if (postgres.closing) break;
    const worker = fork(new URL("./worker.ts", import.meta.url), [], {
      detached: true,
    });
    const exited = once(worker, "exit");
    drain = async () => {
      if (worker.exitCode === null && worker.signalCode === null) worker.kill();
      // The database library force quits after five seconds. End a stuck
      // worker before that, so the database always gets its signal to stop.
      const force = setTimeout(() => {
        try {
          if (worker.pid) process.kill(-worker.pid, "SIGKILL");
        } catch {
          worker.kill("SIGKILL");
        }
      }, 3000);
      await exited;
      clearTimeout(force);
    };
    if (process.env.TEST_WORKSPACE === "1" && process.connected)
      process.send?.({ worker: worker.pid }, () => process.disconnect());
    const [code, signal] = await exited;
    // The worker is a process group leader. Stop any engine or inference
    // children left behind by a crash, without signalling the supervisor.
    if (worker.pid)
      try {
        process.kill(-worker.pid, "SIGKILL");
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        // Darwin can return EPERM for an already empty group. Only accept that
        // result after confirming no live members remain.
        if (code === "EPERM" && process.platform === "darwin") {
          const members = execFileSync("/bin/ps", ["-axo", "pgid=,stat="], {
            encoding: "utf8",
          });
          if (
            members.split("\n").some((line) => {
              const [group, state] = line.trim().split(/\s+/);
              return Number(group) === worker.pid && !state?.startsWith("Z");
            })
          )
            throw e;
        } else if (code !== "ESRCH") throw e;
      }
    // The person pressed Restart to update. desktop.mjs takes it from here.
    if (code === 75) process.exitCode = 75;
    if (postgres.closing || (!signal && (code === 0 || code === 75))) break;
    failures = failures.filter((t) => Date.now() - t < 60000);
    if (recover && failures.length < 2) {
      failures.push(Date.now());
      console.error("Controller interrupted. Reconnecting to the workspace.");
      await new Promise((resolve) =>
        setTimeout(resolve, 1000 * failures.length),
      );
      continue;
    }
    console.error(
      "Workspace worker stopped unexpectedly. Reopen Posse to resume.",
    );
    process.exitCode = 1;
    break;
  }
} finally {
  rmSync(root + "/open.html", { force: true });
  await postgres.stop();
}
