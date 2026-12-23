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
  if (!existsSync(join(root, "before-desktop-040")))
    copy(root, "before-desktop-040");
}
// An update may change how chats are stored. Keep them as they were before the
// latest one. On a Mac disk the copy shares its space with the original.
export function beforeUpdate(root) {
  copy(root, "before-update");
}
function copy(root, name) {
  const source = join(root, "postgres");
  const target = join(root, name);
  if (!existsSync(join(source, "PG_VERSION"))) return;
  if (existsSync(join(source, "postmaster.pid")))
    throw Error("Close the existing workspace before upgrading.");
  const temp = mkdtempSync(join(root, ".before-"));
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
    rmSync(target, { force: true, recursive: true });
    renameSync(temp, target);
  } catch (e) {
    rmSync(temp, { force: true, recursive: true });
    throw e;
  }
}
