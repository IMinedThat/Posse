// Compare the staged app to separately supplied release settings. No network.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createPublicKey } from "node:crypto";
import { execFileSync } from "node:child_process";

import { releaseDirectory } from "./update.mjs";

export function checkChannel(resources, build, env) {
  const {
    POSSE_FEED: feed,
    POSSE_BUILD_NUMBER: number,
    POSSE_PUBLISHER_KEY: key,
  } = env;
  if (
    !number ||
    !/^[1-9][0-9]*$/.test(number) ||
    !Number.isSafeInteger(Number(number)) ||
    number !== build
  )
    throw Error("Set POSSE_BUILD_NUMBER to the reviewed app build");
  if (!feed || !key || releaseDirectory(feed).href !== feed)
    throw Error("Supply the approved HTTPS feed and public key");
  const dir = join(resources, "updates");
  if (readFileSync(join(dir, "feed"), "utf8") !== feed + "\n")
    throw Error("Unexpected update feed");
  const pem = readFileSync(key, "utf8");
  if (!pem.startsWith("-----BEGIN PUBLIC KEY-----"))
    throw Error("Supply a public key only");
  const publisher = createPublicKey(pem);
  if (
    publisher.asymmetricKeyType !== "ed25519" ||
    publisher.export({ type: "spki", format: "pem" }) !==
      readFileSync(join(dir, "publisher.pem"), "utf8")
  )
    throw Error("Unexpected update publisher");
  for (const name of ["update.mjs", "check-update.sh"]) {
    if (
      !readFileSync(join(dir, name)).equals(
        readFileSync(new URL(name, import.meta.url)),
      )
    )
      throw Error("Bundled update scripts differ from reviewed source");
  }
  for (const file of [
    join(dir, "check-update.sh"),
    join(resources, "bin/node"),
  ]) {
    const stat = statSync(file);
    if (!stat.isFile() || !(stat.mode & 0o111))
      throw Error("Missing update executable");
  }
}

if (typeof import.meta.main !== "boolean")
  throw Error("Use the pinned Node runtime");
if (import.meta.main) {
  const contents = join(process.argv[2], "Contents");
  const build = execFileSync(
    "/usr/libexec/PlistBuddy",
    ["-c", "Print CFBundleVersion", join(contents, "Info.plist")],
    { encoding: "utf8" },
  ).trim();
  checkChannel(join(contents, "Resources"), build, process.env);
  console.log("Bundled update channel matches release settings");
}
