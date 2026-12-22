import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
// @ts-ignore the release script is plain Node and runs without the application
import { render } from "../deploy/mac/rust-notices.mjs";

test("Rust notices preserve attributions, deduplicate identical texts and reject unreviewed omissions", () => {
  const dir = mkdtempSync(join(tmpdir(), "posse-notice-"));
  const pkg = {
    name: "sample",
    version: "0.1.0",
    license: "MIT",
    manifest_path: join(dir, "Cargo.toml"),
  };
  try {
    writeFileSync(
      join(dir, ".cargo_vcs_info.json"),
      JSON.stringify({ git: { sha1: "123" } }),
    );
    assert.throws(() => render([pkg]), /Review missing/);
    writeFileSync(join(dir, "LICENSE"), "Terms for sample");
    writeFileSync(join(dir, "NOTICE"), "Special attribution");
    const notices = render([pkg, { ...pkg, name: "second" }]);
    assert.match(notices, /second 0.1.0/);
    assert.equal(notices.split("Terms for sample").length, 2);
    assert.match(notices, /Special attribution/);
    assert.match(notices, /corresponding source under MPL-2.0/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("model staging rejects corrupt weights, unreviewed files and changed notices", () => {
  execFileSync("python3", [
    "-I",
    "-B",
    "-c",
    `
import tempfile, hashlib, runpy
from pathlib import Path
from unittest import TestCase
runtime = runpy.run_path("deploy/mac/models.py")
digest = hashlib.sha256(b"data").hexdigest()
models = runtime["MODELS"]
models.clear()
models["fixture"] = {"repo":"test","revision":"123","files":{"weights":{"sha256":digest}}}
runtime["TOKENIZERS"]["files"] = {"module.so":{"sha256":digest}}
check = runtime["check"]
with tempfile.TemporaryDirectory() as d:
    root = Path(d)
    folder = root / "models/fixture"
    site = root / ".lab/model/site-packages"
    folder.mkdir(parents=True)
    site.mkdir(parents=True)
    (folder/"weights").write_bytes(b"data")
    (site/"module.so").write_bytes(b"wrong")
    with TestCase().assertRaises(ValueError): check(root,True)
    (site/"module.so").write_bytes(b"data")
    check(root,True)
    check(root,False)
    (folder/"weights").write_bytes(b"corrupt")
    with TestCase().assertRaises(ValueError): check(root,False)
    (folder/"weights").write_bytes(b"data")
    (folder/"other").touch()
    with TestCase().assertRaises(ValueError): check(root,False)
    (folder/"other").unlink()
    for name in ("local-inference.txt", "NOTICE", "bloub.txt", "LICENSE-2.0.txt"):
        path = root / "third-party" / name
        original = path.read_bytes()
        path.write_text("wrong")
        with TestCase().assertRaises(ValueError): check(root,False)
        path.write_bytes(original)
`,
  ]);
});
