// The feed and Ed25519 public key are provisioned by the distributor, never
// obtained from a release description. Staging never executes a download.
import { createHash, createPublicKey, verify } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { readFile, mkdir, link, rm, mkdtemp, lstat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { join, resolve } from "node:path";

import { execFileSync } from "node:child_process";

export const maxBytes = 6 * 1024 ** 3;
export function validate(
  data,
  current,
  now = Date.now(),
  allowCurrent = false,
) {
  if (
    data.product !== "Posse" ||
    data.platform !== "darwin-arm64" ||
    !Number.isSafeInteger(data.build) ||
    !Number.isSafeInteger(current) ||
    current < 1 ||
    data.build < current ||
    (!allowCurrent && data.build === current) ||
    !Number.isSafeInteger(data.expires) ||
    data.expires <= now ||
    data.expires > now + 90 * 86400000 ||
    !Number.isSafeInteger(data.size) ||
    data.size < 1 ||
    data.size > maxBytes ||
    typeof data.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(data.sha256)
  )
    throw Error("Incompatible, expired or outdated release");
  return data;
}
export function authenticate(
  envelope,
  pem,
  current,
  now = Date.now(),
  allowCurrent = false,
) {
  const key = createPublicKey(pem);
  if (
    key.asymmetricKeyType !== "ed25519" ||
    typeof envelope.message !== "string" ||
    typeof envelope.signature !== "string" ||
    !verify(
      null,
      Buffer.from(envelope.message),
      key,
      Buffer.from(envelope.signature, "base64"),
    )
  )
    throw Error("Invalid release signature");
  return validate(JSON.parse(envelope.message), current, now, allowCurrent);
}
export async function fingerprint(file) {
  let size = 0;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) {
    size += chunk.length;
    if (size > maxBytes) throw Error("Installer too large");
    hash.update(chunk);
  }
  return { size, sha256: hash.digest("hex") };
}
export async function stage(stream, meta, folder, assess) {
  await mkdir(folder, { mode: 0o700, recursive: true });
  const tmp = await mkdtemp(join(folder, ".pending-"));
  const file = join(tmp, "Posse.pkg");
  const ready = join(folder, "Posse-" + meta.build + ".pkg");
  try {
    let size = 0;
    const hash = createHash("sha256");
    await pipeline(
      stream,
      async function* (source) {
        for await (const chunk of source) {
          size += chunk.length;
          if (size > meta.size) throw Error("Unexpected installer length");
          hash.update(chunk);
          yield chunk;
        }
      },
      createWriteStream(file, { flags: "wx", mode: 0o600 }),
    );
    if (size !== meta.size || hash.digest("hex") !== meta.sha256)
      throw Error("Incomplete or corrupt installer");
    await assess(file);
    await link(file, ready);
    return ready;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
export function assess(file) {
  if (process.platform !== "darwin")
    throw Error("Run installer checks on macOS");
  execFileSync("/usr/sbin/pkgutil", ["--check-signature", file]);
  execFileSync("/usr/sbin/spctl", ["--assess", "--type", "install", file]);
}
export async function cached(folder, meta, check) {
  const file = join(folder, "Posse-" + meta.build + ".pkg");
  const info = await lstat(file).catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
  if (!info) return;
  if (
    !info.isFile() ||
    info.size !== meta.size ||
    (await fingerprint(file)).sha256 !== meta.sha256
  )
    throw Error("Review the existing installer before downloading again");
  await check(file);
  return file;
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
export async function download(feed, pem, current, folder) {
  const base = releaseDirectory(feed);
  async function get(name, timeout) {
    const res = await fetch(new URL(name, base), {
      redirect: "error",
      signal: AbortSignal.timeout(timeout),
    });
    if (res.status !== 200 || !res.body) throw Error("Release unavailable");
    return res.body;
  }
  let raw = Buffer.alloc(0);
  for await (const chunk of await get("latest.json", 15000)) {
    if (raw.length + chunk.length > 16384) throw Error("Oversized metadata");
    raw = Buffer.concat([raw, chunk]);
  }
  const meta = authenticate(
    JSON.parse(raw.toString()),
    pem,
    current,
    Date.now(),
    true,
  );
  if (meta.build === current) return null;
  const ready = await cached(folder, meta, assess);
  if (ready) return ready;
  return stage(
    await get("Posse-" + meta.build + ".pkg", 3600000),
    meta,
    folder,
    assess,
  );
}
if (typeof import.meta.main !== "boolean")
  throw Error("Use the pinned Node runtime");
if (import.meta.main) {
  if (process.platform !== "darwin" || process.arch !== "arm64")
    throw Error("Apple Silicon required");
  const [feed, key, build, folder] = process.argv.slice(2);
  if (!folder)
    throw Error(
      "Supply HTTPS directory, trusted public key file, installed build and staging directory",
    );
  const ready = await download(
    feed,
    await readFile(key),
    Number(build),
    resolve(folder),
  );
  if (ready) console.log("Verified installer", ready);
  else console.log("Posse is up to date");
}
