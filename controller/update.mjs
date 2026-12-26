// Posse has no paid Apple signature, so an update proves where it came from
// with the publisher's own key. The public half and the address to look at are
// inside the app. A release page, a mirror or a redirect can't change either.
import { execFile } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import {
  accessSync,
  constants,
  createReadStream,
  createWriteStream,
  existsSync,
  readFileSync,
  renameSync,
} from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { get } from "node:https";
import { basename, dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";

const run = promisify(execFile);
const identifier = "local.personalai.desktop";
// GitHub refuses a release file of 2 GB or more.
export const maxBytes = 2 * 1024 ** 3;

export function validate(data) {
  const { product, platform, build, version, file, size, sha256 } = data ?? {};
  if (
    product !== "Posse" ||
    platform !== "darwin-arm64" ||
    !Number.isSafeInteger(build) ||
    build < 1 ||
    !/^\d+\.\d+\.\d+(-[a-z]+\.\d+)?$/.test(version) ||
    typeof file !== "string" ||
    new URL(file).protocol !== "https:" ||
    !Number.isSafeInteger(size) ||
    size < 1 ||
    size > maxBytes ||
    !/^[a-f0-9]{64}$/.test(sha256)
  )
    throw Error("Unexpected update details");
  return { product, platform, build, version, file, size, sha256 };
}
export function authenticate(envelope, pem) {
  const key = createPublicKey(pem);
  if (
    key.asymmetricKeyType !== "ed25519" ||
    typeof envelope?.message !== "string" ||
    typeof envelope.signature !== "string" ||
    !verify(
      null,
      Buffer.from(envelope.message),
      key,
      Buffer.from(envelope.signature, "base64"),
    )
  )
    throw Error("Invalid update signature");
  return validate(JSON.parse(envelope.message));
}
export async function fingerprint(file) {
  let size = 0;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) {
    size += chunk.length;
    if (size > maxBytes) throw Error("Download too large");
    hash.update(chunk);
  }
  return { size, sha256: hash.digest("hex") };
}
export function releaseDirectory(feed) {
  const base = new URL(feed);
  if (
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    !base.pathname.endsWith("/")
  )
    throw Error("Use a trusted HTTPS release directory");
  return base;
}

// The app this Node came with, when that app has an update channel. A checkout,
// a server or a copy someone built has none and never replaces itself.
export function installed(node = process.execPath) {
  const resources = resolve(dirname(node), "..");
  const app = resolve(resources, "../..");
  const read = (name) => readFileSync(join(resources, "updates", name), "utf8");
  if (
    !app.endsWith(".app") ||
    !existsSync(join(resources, "updates/feed")) ||
    !existsSync(join(resources, "updates/publisher.pem"))
  )
    return;
  return { app, feed: read("feed").trim(), key: read("publisher.pem") };
}
export async function buildOf(app) {
  const read = async (key) =>
    (
      await run("/usr/bin/plutil", [
        "-extract",
        key,
        "raw",
        join(app, "Contents/Info.plist"),
      ])
    ).stdout.trim();
  if ((await read("CFBundleIdentifier")) !== identifier)
    throw Error("Not a Posse app");
  const build = Number(await read("CFBundleVersion"));
  if (!Number.isSafeInteger(build) || build < 1) throw Error("Unknown build");
  return build;
}
// macOS runs a freshly downloaded app from a hidden read-only place until it is
// moved, and an app opened from its disk image can't be replaced either.
export function movable(app) {
  if (app.startsWith("/Volumes/") || app.includes("/AppTranslocation/"))
    return false;
  try {
    accessSync(dirname(app), constants.W_OK);
    accessSync(app, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

// Beside the app, so putting it in place is one rename on the same disk.
const beside = (app, name) =>
  join(dirname(app), "." + basename(app, ".app") + "-" + name + ".app");
const sound = (app) =>
  run("/usr/bin/codesign", ["--verify", "--strict", "--deep", app]);
const remove = (path) => rm(path, { recursive: true, force: true });

// Every address on the way has to be a secure one. A connection that goes quiet
// for a minute is given up, and tried again the next time Posse looks.
function open(url, signal, redirects = 0) {
  return new Promise((ok, fail) => {
    const request = get(
      url,
      { signal, timeout: 60000, headers: { "user-agent": "Posse" } },
      (response) => {
        const { statusCode, headers } = response;
        if (statusCode === 200) return ok(response);
        response.resume();
        if (statusCode >= 300 && statusCode < 400 && headers.location) {
          if (redirects > 0 && URL.canParse(headers.location, url))
            return ok(
              open(new URL(headers.location, url), signal, redirects - 1),
            );
        }
        fail(Error("Update unavailable"));
      },
    );
    request.on("timeout", () => request.destroy(Error("No answer")));
    request.on("error", fail);
  });
}
export async function latest(feed, key, signal) {
  const response = await open(
    new URL("latest.json", releaseDirectory(feed)),
    AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  );
  let raw = "";
  response.setEncoding("utf8");
  for await (const chunk of response) {
    raw += chunk;
    if (raw.length > 16384) throw Error("Oversized update details");
  }
  return authenticate(JSON.parse(raw), key);
}
// GitHub sends downloads on to its file servers. What arrives has to match the
// signed size and hash, whichever server it came from.
export async function download(meta, folder, signal, progress = () => {}) {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const dir = await mkdtemp(join(folder, "download-"));
  try {
    const until = AbortSignal.any([signal, AbortSignal.timeout(3 * 3600000)]);
    let size = 0;
    const hash = createHash("sha256");
    await pipeline(
      await open(meta.file, until, 5),
      async function* (source) {
        for await (const chunk of source) {
          size += chunk.length;
          if (size > meta.size) throw Error("Unexpected update length");
          hash.update(chunk);
          progress(size / meta.size);
          yield chunk;
        }
      },
      createWriteStream(join(dir, "Posse.dmg"), { flags: "wx", mode: 0o600 }),
      { signal: until },
    );
    if (size !== meta.size || hash.digest("hex") !== meta.sha256)
      throw Error("Incomplete or changed update");
    return dir;
  } catch (e) {
    await remove(dir);
    throw e;
  }
}
// Copy the new app beside the old one. It only gets the name that install()
// looks for once every check has passed.
export async function prepare(dir, meta, app) {
  const disk = join(dir, "disk");
  const part = beside(app, "part");
  try {
    await mkdir(disk);
    await run("/usr/bin/hdiutil", [
      "attach",
      "-quiet",
      "-nobrowse",
      "-readonly",
      "-mountpoint",
      disk,
      join(dir, "Posse.dmg"),
    ]);
    await remove(part);
    await run("/usr/bin/ditto", [join(disk, "Posse.app"), part]);
    await sound(part);
    if ((await buildOf(part)) !== meta.build)
      throw Error("Another build than announced");
    await discard(app);
    renameSync(part, beside(app, "next"));
  } finally {
    await remove(part);
    await run("/usr/bin/hdiutil", ["detach", "-quiet", "-force", disk]).catch(
      () => {},
    );
    await remove(dir);
  }
}
// The build that is waiting to be put in place, if it is newer than this one.
export async function waiting(app) {
  if (!existsSync(beside(app, "next"))) return;
  const build = await buildOf(beside(app, "next")).catch(() => 0);
  if (build > (await buildOf(app))) return build;
}
export const discard = (app) => remove(beside(app, "next"));
export const tidy = (app) =>
  Promise.all([remove(beside(app, "part")), remove(beside(app, "old"))]);

// Runs after the window and the database have closed. The old app moves aside
// and comes back if the new one can't take its place.
export async function install(app, before = () => {}) {
  if (!movable(app) || !(await waiting(app))) return false;
  const next = beside(app, "next"),
    old = beside(app, "old");
  await sound(next);
  await remove(old);
  before();
  // Someone may have opened Posse again in the meantime. Leave that one alone
  // and use the next chance.
  const { stdout } = await run("/bin/ps", ["-axo", "pid=,command="], {
    maxBuffer: 16777216,
  });
  if (
    stdout
      .split("\n")
      .some(
        (line) =>
          line.includes(app + "/Contents/") && parseInt(line) !== process.pid,
      )
  )
    return false;
  renameSync(app, old);
  try {
    renameSync(next, app);
  } catch (e) {
    renameSync(old, app);
    throw e;
  }
  await remove(old).catch(() => {});
  return true;
}
