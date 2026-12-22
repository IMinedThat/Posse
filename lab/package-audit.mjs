// Local preview only. Generate the inventory after smoke tests have removed their data.
import { createHash } from "node:crypto";
import {
  existsSync,
  createReadStream,
  lstatSync,
  realpathSync,
  readlinkSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { resolve, relative, join, isAbsolute } from "node:path";
import assert from "node:assert/strict";
const managed = "build/current/Posse.app";
const requested = process.argv.slice(2).find((arg) => arg !== "--verify");
const root = realpathSync(
  requested ?? (existsSync(managed) ? managed : "build/Posse.app"),
);
const manifest = "build/mac-preview.sha256";
const rows = [];
async function visit(dir) {
  for (const name of readdirSync(dir).sort()) {
    const file = join(dir, name);
    const local = relative(root, file);
    assert(!/[\r\n]/.test(local));
    const stats = lstatSync(file);
    assert(
      !/^(?:vault-.*|account-.*|\.env|\.npmrc|\.ssh|\.git|owner|auth\.json|open\.html|\.DS_Store|.*\.key|password|\.pgpass|\.netrc|id_rsa)$/.test(
        name,
      ),
      "Unexpected runtime data in " + local,
    );
    if (stats.isSymbolicLink()) {
      const link = readlinkSync(file);
      assert(
        !isAbsolute(link) && realpathSync(file).startsWith(root + "/"),
        "External link in " + local,
      );
      rows.push(
        createHash("sha256")
          .update("link:" + link)
          .digest("hex") +
          "  " +
          local,
      );
    } else if (stats.isDirectory()) await visit(file);
    else {
      assert(
        stats.isFile() && !(stats.mode & 2),
        "Unexpected file mode in " + local,
      );
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(file)) hash.update(chunk);
      rows.push(hash.digest("hex") + "  " + local);
    }
  }
}
assert.deepEqual(readdirSync(join(root, "Contents/Resources/.lab")).sort(), [
  "engines",
  "model",
  "providers",
]);
await visit(root);
const result = rows.join("\n") + "\n";
if (process.argv.includes("--verify"))
  assert(
    readFileSync(manifest, "utf8") === result,
    "Preview changed since the audit",
  );
else writeFileSync(manifest, result, { mode: 0o600 });
console.log("Checked", rows.length, "files and links in the local preview");
