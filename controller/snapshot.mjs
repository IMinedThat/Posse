import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  renameSync,
  rmSync,
  constants,
} from "node:fs";
import { join } from "node:path";

// Run before starting the embedded server. Keep one local rollback point,
// never include browser profiles, vault files, SSH keys or engine homes.
export function beforeRosterUpgrade(root) {
  const source = join(root, "postgres");
  const target = join(root, "before-desktop-040");
  if (!existsSync(join(source, "PG_VERSION")) || existsSync(target)) return;
  if (existsSync(join(source, "postmaster.pid")))
    throw Error("Close the existing workspace before upgrading.");
  const temp = mkdtempSync(join(root, ".before-roster-"));
  try {
    chmodSync(temp, 0o700);
    const dest = join(temp, "postgres");
    cpSync(source, dest, {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
      filter(path) {
        if (lstatSync(path).isSymbolicLink())
          throw Error(
            "An external PostgreSQL directory needs a separate backup.",
          );
        return true;
      },
    });
    chmodSync(dest, 0o700);
    if (
      existsSync(join(source, "postmaster.pid")) ||
      existsSync(join(dest, "postmaster.pid"))
    )
      throw Error("Workspace was started during backup.");
    renameSync(temp, target);
  } catch (e) {
    rmSync(temp, { force: true, recursive: true });
    throw e;
  }
}
