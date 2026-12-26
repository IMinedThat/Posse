// Offline publisher tool. Describes one download and signs that description.
// The private key arrives on standard input and stays outside the checkout.
import { execFileSync } from "node:child_process";
import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  authenticate,
  buildOf,
  fingerprint,
  installed,
  validate,
} from "../../controller/update.mjs";

const [dmg, file, out] = process.argv.slice(2);
if (!out)
  throw Error("Supply Posse.dmg, its public address and a new metadata file");
const key = createPrivateKey({
  key: Buffer.from(readFileSync(0, "utf8").trim(), "base64url"),
  format: "der",
  type: "pkcs8",
});
// Read the build from the download itself, and make sure the app inside trusts
// this key. Anything else would leave people with a version that can't update.
const disk = mkdtempSync(join(tmpdir(), "posse-sign-"));
let build, version;
let mounted = false;
try {
  execFileSync("/usr/bin/hdiutil", [
    "attach",
    "-quiet",
    "-nobrowse",
    "-readonly",
    "-mountpoint",
    disk,
    dmg,
  ]);
  mounted = true;
  const app = join(disk, "Posse.app");
  execFileSync("/usr/bin/codesign", ["--verify", "--strict", "--deep", app]);
  build = await buildOf(app);
  version = execFileSync(
    "/usr/bin/plutil",
    [
      "-extract",
      "CFBundleShortVersionString",
      "raw",
      join(app, "Contents/Info.plist"),
    ],
    { encoding: "utf8" },
  ).trim();
  const channel = installed(join(app, "Contents/Resources/bin/node"));
  if (!channel || !createPublicKey(channel.key).equals(createPublicKey(key)))
    throw Error("This app has no update channel for this key");
} finally {
  if (mounted) execFileSync("/usr/bin/hdiutil", ["detach", "-quiet", disk]);
  // Never descend into a mountpoint, even after an unsuccessful attach.
  try {
    rmdirSync(disk);
  } catch (error) {
    if (mounted && error.code !== "ENOENT") throw error;
  }
}
const message = JSON.stringify(
  validate({
    product: "Posse",
    platform: "darwin-arm64",
    build,
    version,
    file,
    ...(await fingerprint(dmg)),
  }),
);
const envelope = {
  message,
  signature: sign(null, Buffer.from(message), key).toString("base64"),
};
authenticate(
  envelope,
  createPublicKey(key).export({ type: "spki", format: "pem" }),
);
writeFileSync(out, JSON.stringify(envelope) + "\n", { flag: "wx" });
console.log("Signed Posse", version, "build", build);
