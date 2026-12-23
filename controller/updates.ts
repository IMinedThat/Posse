import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { root } from "./workspace.ts";
import {
  buildOf,
  discard,
  download,
  installed,
  latest,
  movable,
  prepare,
  tidy,
  waiting,
} from "./update.mjs";

// Looks for a newer Posse, downloads it in the background and keeps it ready.
// desktop.mjs puts it in place once the window has closed.
const testing = process.env.TEST_WORKSPACE === "1";
const here =
  !testing || process.env.TEST_UPDATES === "1" ? installed() : undefined;
const folder = root + "/updates";
const choice = root + "/updates.json";
// Written by desktop.mjs when macOS wouldn't let the new app take its place.
const refused = root + "/update-refused";

let auto = true;
try {
  auto = JSON.parse(readFileSync(choice, "utf8")).auto !== false;
} catch {}
let state: "current" | "checking" | "downloading" | "ready" | "failed" =
  "current";
let version: string | undefined;
let share = 0;
let checked: number | undefined;
let working: Promise<void> | undefined;
let leaving = new AbortController();

export const updates = () => ({
  // A copy without an update channel says so, and has nothing to press.
  available: !!here,
  auto,
  state,
  version,
  percent: Math.floor(share * 100),
  checked,
  // Where Posse is, or macOS, may not let it replace itself.
  manual: !!here && (!movable(here.app) || existsSync(refused)),
});

async function look({ app, feed, key }: NonNullable<typeof here>) {
  const { signal } = leaving;
  state = "checking";
  try {
    const meta = await latest(feed, key, signal);
    checked = Date.now();
    if (meta.build <= (await buildOf(app))) {
      state = "current";
      return;
    }
    version = meta.version;
    if ((await waiting(app)) === meta.build || !movable(app)) {
      state = "ready";
      return;
    }
    share = 0;
    state = "downloading";
    const dir = await download(meta, folder, signal, (n: number) => {
      share = n;
    });
    await prepare(dir, meta, app);
    if (signal.aborted) await discard(app);
    signal.throwIfAborted();
    rmSync(refused, { force: true });
    state = "ready";
  } catch (e) {
    state = signal.aborted ? "current" : "failed";
    if (!signal.aborted)
      console.error("Couldn’t update Posse:", (e as Error).message);
  }
}
export function check() {
  if (!here) return;
  // The old wait for a download that was called off comes first.
  working ??= look(here).finally(() => {
    working = undefined;
  });
  return working;
}
export async function automatic(on: boolean) {
  auto = on;
  writeFileSync(choice, JSON.stringify({ auto }), { mode: 0o600 });
  if (!here) return;
  if (on) return void check();
  // Off means nothing gets installed on the way out either.
  leaving.abort();
  await working;
  leaving = new AbortController();
  await discard(here.app);
  state = "current";
}
let first: NodeJS.Timeout | undefined, often: NodeJS.Timeout | undefined;
export async function startUpdates() {
  if (!here) return;
  const { app } = here;
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  // What an interrupted update left behind.
  await tidy(app).catch(() => {});
  for (const name of await readdir(folder))
    if (name.startsWith("download-"))
      await rm(join(folder, name), { recursive: true, force: true }).catch(
        () => {},
      );
  if (!(await waiting(app))) {
    await discard(app).catch(() => {});
    rmSync(refused, { force: true });
  }
  const look = () => void (auto && check());
  first = setTimeout(look, testing ? 0 : 15000);
  often = setInterval(look, 4 * 3600000);
}
export function stopUpdates() {
  clearTimeout(first);
  clearInterval(often);
  leaving.abort();
}
