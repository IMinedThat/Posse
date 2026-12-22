import {
  lstatSync,
  readFileSync,
  writeFileSync,
  renameSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const marker = ".posse-build",
  name = "Posse.app";
// Builds made before the app was renamed can still be replaced.
const known = { [marker]: name, ".any-bot-build": "Any Bot.app" };
const signature = "Managed by deploy/package-mac.sh\n";
const stat = (path) => lstatSync(path, { throwIfNoEntry: false });

// Only replace an output we created. Never touch an installed copy or
// turn a failed smoke test into a new current build.
export function promote(root, stage) {
  const current = join(root, "current"),
    previous = join(root, ".replacing");
  if (
    !stat(root)?.isDirectory() ||
    dirname(stage) !== root ||
    !/^stage-[a-zA-Z0-9]+$/.test(basename(stage)) ||
    !stat(stage)?.isDirectory() ||
    readdirSync(stage).length !== 1 ||
    !stat(join(stage, name))?.isDirectory() ||
    !stat(join(stage, name, "Contents/MacOS/launcher"))?.isFile()
  )
    throw Error("Invalid Mac staging directory");
  if (stat(previous))
    throw Error(
      "Inspect build/.replacing after an interrupted build before continuing.",
    );
  const replace = !!stat(current);
  if (replace) {
    const [mark, app] =
      Object.entries(known).find(([file]) => stat(join(current, file))) ?? [];
    if (
      !stat(current).isDirectory() ||
      !mark ||
      !stat(join(current, app))?.isDirectory() ||
      !stat(join(current, mark))?.isFile() ||
      readFileSync(join(current, mark), "utf8") !== signature ||
      readdirSync(current).some((f) => ![mark, app, ".DS_Store"].includes(f))
    )
      throw Error(
        "Refusing to overwrite an unmanaged build/current directory.",
      );
    if (
      execFileSync("/bin/ps", ["-axo", "command="], {
        encoding: "utf8",
        maxBuffer: 16777216,
      }).includes(join(current, app) + "/Contents/")
    )
      throw Error("Quit the current development app before replacing it.");
  }
  writeFileSync(join(stage, marker), signature, { flag: "wx", mode: 0o600 });
  if (replace) renameSync(current, previous);
  try {
    renameSync(stage, current);
  } catch (e) {
    if (replace) renameSync(previous, current);
    throw e;
  }
  if (replace) rmSync(previous, { recursive: true });
  return join(current, name);
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(
    "Verified " + promote(resolve("build"), resolve(process.argv[2])),
  );
