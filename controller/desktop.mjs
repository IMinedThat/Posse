import { resolve } from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  accessSync,
  closeSync,
  constants,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { createHmac, randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { beforeUpdate } from "./snapshot.mjs";
import { install, installed } from "./update.mjs";
const smoke = process.argv.includes("--check");
// The app launcher becomes the window itself and starts this file with --host.
// Standard input ends when that window closes. Descriptor 3 takes the key.
const host = process.argv.includes("--host");
const run = randomUUID();
const dir = resolve(
  process.env.PERSONAL_AI_DATA || ".lab",
  smoke ? "test-" + run : "app",
);
const built = "src-tauri/target/debug/";
const binary = process.env.PERSONAL_AI_DATA
  ? "../MacOS/personal-ai"
  : existsSync(built + "Posse.app")
    ? built + "Posse.app/Contents/MacOS/personal-ai"
    : built + "personal-ai";
if (!host) accessSync(binary, constants.X_OK);
// Only hand the workspace key to a window after verifying the existing listener.
async function running() {
  const nonce = randomUUID();
  let response;
  try {
    response = await fetch("http://127.0.0.1:4317/desktop?nonce=" + nonce, {
      redirect: "error",
      signal: AbortSignal.timeout(2500),
    });
  } catch (e) {
    if (e.cause?.code === "ECONNREFUSED") return false;
    throw e;
  }
  if (
    !response.ok ||
    (await response.json()) !==
      createHmac("sha256", readFileSync(dir + "/owner"))
        .update("desktop:" + nonce)
        .digest("hex")
  )
    throw Error("Port 4317 is occupied by a different or outdated workspace.");
  return true;
}
const attached = !smoke && (await running());
const controller = attached
  ? null
  : spawn(process.execPath, ["--import", "tsx", "controller/main.ts"], {
      env: {
        ...process.env,
        PERSONAL_AI_DATABASE: "embedded",
        POSSE_RECOVER: smoke ? "0" : "1",
        NATIVE_SMOKE: smoke ? "1" : "0",
        TEST_WORKSPACE: smoke ? "1" : "0",
        TEST_RUN: run,
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
const exited = controller ? once(controller, "exit") : null;
const closed = host ? once(process.stdin.resume(), "end") : null;
let window,
  quit = false,
  restart = false;
closed?.then(() => {
  quit = true;
  close();
});
const close = () => {
  if (window && !window.killed) window.kill();
  if (controller && !controller.killed) controller.kill();
};
process.once("SIGINT", close);
process.once("SIGTERM", close);
try {
  const timeout = setTimeout(close, smoke ? 95000 : 30000);
  try {
    let ready = attached;
    if (controller)
      for await (const line of createInterface({ input: controller.stdout })) {
        if (line.startsWith("Ready.")) {
          ready = true;
          break;
        }
      }
    if (quit) ready = true;
    if (!ready)
      throw Error("Close any running workspace before starting the desktop.");
    if (host) {
      if (!quit) writeSync(3, readFileSync(dir + "/owner"));
      closeSync(3);
      clearTimeout(timeout);
      const [code] =
        (await Promise.race([closed, ...(exited ? [exited] : [])])) ?? [];
      // The person pressed Restart to update. The window started this process.
      restart = !quit && code === 75;
      if (restart) process.kill(process.ppid, "SIGTERM");
      else if (!quit) throw Error("The workspace stopped unexpectedly.");
    } else await openWindow(timeout);
  } finally {
    clearTimeout(timeout);
  }
} finally {
  close();
  await exited;
  if (host && controller && (quit || restart)) await update();
  if (smoke) rmSync(dir, { recursive: true, force: true });
}
// The window and the database are closed, so a waiting update can take over.
async function update() {
  const here = installed();
  if (!here) return;
  if (restart) await closed;
  try {
    if (await install(here.app, () => beforeUpdate(dir)))
      console.log("Updated Posse");
  } catch (e) {
    console.error("Couldn’t replace Posse:", e.message);
    writeFileSync(dir + "/update-refused", "", { mode: 0o600 });
  }
  if (restart) execFileSync("/usr/bin/open", [here.app]);
}
async function openWindow(timeout) {
  window = spawn(binary, [], {
    env: {
      ...process.env,
      DESKTOP_CHECK: smoke ? "1" : "0",
      CHECK_EXPORT: smoke ? resolve(dir, "desktop.json") : undefined,
    },
    stdio: ["pipe", "inherit", "inherit"],
  });
  window.stdin.on("error", () => {});
  window.stdin.end(readFileSync(dir + "/owner"));
  if (!smoke) clearTimeout(timeout);
  const result = await Promise.race([
    once(window, "exit"),
    ...(exited ? [exited.then(() => [1])] : []),
  ]);
  if (result[0] !== 0) throw Error("Desktop closed unexpectedly");
  if (smoke) {
    const exported = JSON.parse(readFileSync(dir + "/desktop.json", "utf8"));
    if (exported.bot !== "AI Scout" || exported.events.at(-1)?.kind !== "done")
      throw Error("Invalid desktop export");
    console.log("Verified native JSON download");
  }
}
