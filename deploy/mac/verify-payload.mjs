// The native executable contains build paths and a machine-specific signature.
// These portable components can also be compared byte for byte.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

export function fingerprint(root) {
  const paths = [
    "lab/adapter.ts",
    "lab/connectors.ts",
    "lab/protocol.ts",
    "lab/contracts.ts",
  ];
  function visit(dir) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (entry.name === ".DS_Store") continue;
      const file = dir + "/" + entry.name;
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile()) paths.push(file);
      else throw Error("Unexpected link or device in " + file);
    }
  }
  visit("dist");
  visit("controller");
  const hash = createHash("sha256");
  for (const name of paths.sort()) {
    const data = readFileSync(join(root, name));
    hash.update(name + "\0" + data.length + "\0");
    hash.update(data);
  }
  return hash.digest("hex");
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const [, , tag, commit, dir] = process.argv;
  const records = JSON.parse(
    readFileSync(new URL("./payloads.json", import.meta.url)),
  );
  const record = records[tag];
  if (!record) console.log("No recorded historical digest for this version.");
  else {
    assert.equal(record.commit, commit, "Unexpected tag target");
    assert.equal(
      fingerprint(resolve(dir)),
      record.sha256,
      "Rebuilt package contents have changed",
    );
    console.log("Matched historical web assets, controller and adapter files.");
  }
}
