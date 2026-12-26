import {
  closeSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import { dirname } from "node:path";

// Replaces a private file in one step. The new one is on the disk before it takes
// the place of the old one, so a power cut leaves one of the two and never half.
// `check` reads what really arrived there and can still refuse.
export async function replaceFile(
  file: string,
  bytes: Buffer,
  check?: (written: Buffer) => unknown,
  beforeRename?: () => void,
) {
  const next = file + ".tmp";
  try {
    // One that was left behind may be readable by others.
    rmSync(next, { force: true });
    const to = openSync(next, "wx", 0o600);
    try {
      for (let at = 0; at < bytes.length;) at += writeSync(to, bytes, at);
      fsyncSync(to);
    } finally {
      closeSync(to);
    }
    const written = readFileSync(next);
    if (!written.equals(bytes)) throw Error("This file wasn’t kept");
    if (check) {
      await check(written);
      if (!readFileSync(next).equals(bytes))
        throw Error("The new file changed");
    }
    // No yield between the destination check and the commit.
    beforeRename?.();
    renameSync(next, file);
  } catch (e) {
    rmSync(next, { force: true });
    throw e;
  }
  // The new name should last too. It is in place, so trouble with this is no
  // reason to say that nothing was saved.
  try {
    const folder = openSync(dirname(file), "r");
    try {
      fsyncSync(folder);
    } finally {
      closeSync(folder);
    }
  } catch {}
}
