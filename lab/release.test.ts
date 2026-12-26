import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  readFileSync,
  writeFileSync,
  symlinkSync,
  utimesSync,
} from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

test("source archive normalizes ownership and time, preserves executable mode and rejects private content", () => {
  const temp = mkdtempSync(join(tmpdir(), "posse-source-"));
  const root = join(temp, "source");
  const file = join(root, "posse");
  const args = ["-I", "deploy/release/privacy.py", root, "--archive"];
  const output = join(temp, "out.gz");
  const blocked = () => {
    const r = spawnSync("python3", [...args, output], { encoding: "utf8" });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /ValueError:/);
  };
  try {
    mkdirSync(root);
    writeFileSync(file, "test", { mode: 0o700 });
    execFileSync("python3", [...args, output]);
    const bytes = readFileSync(output);
    const header = gunzipSync(bytes).subarray(0, 512);
    assert.equal(header.toString("utf8", 265, 329).replaceAll("\0", ""), "");
    assert.equal(parseInt(header.toString("ascii", 100, 107), 8), 0o755);
    utimesSync(file, 1000, 1000);
    rmSync(output);
    execFileSync("python3", [...args, output]);
    assert.deepEqual(readFileSync(output), bytes);
    rmSync(output);
    symlinkSync(file, join(root, "linked"));
    blocked();
    rmSync(join(root, "linked"));
    writeFileSync(join(root, ".env.production"), "test");
    blocked();
    rmSync(join(root, ".env.production"));
    for (const encoding of ["utf8", "utf16le"] as const) {
      writeFileSync(
        file,
        Buffer.concat([
          Buffer.alloc(1024 * 1024 - 2),
          Buffer.from(homedir() + "/private", encoding),
        ]),
      );
      blocked();
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("Mac staging rejects regenerated caches, external links and embedded machine paths", () => {
  const root = mkdtempSync(join(tmpdir(), "posse-bundle-"));
  const dir = join(
    root,
    "Contents/Resources/python/lib/python3.12/__pycache__",
  );
  const file = join(dir, "sample.pyc");
  const run = () =>
    spawnSync("python3", ["-I", "deploy/release/privacy.py", root], {
      encoding: "utf8",
    }).status;
  try {
    mkdirSync(dir, { recursive: true });
    const header = Buffer.from([203, 13, 13, 10, 3, 0, 0, 0]);
    writeFileSync(file, header);
    assert.equal(run(), 0);
    writeFileSync(file, Buffer.alloc(8));
    assert.equal(run(), 1);
    writeFileSync(
      file,
      Buffer.concat([header, Buffer.from(homedir() + "/private")]),
    );
    assert.equal(run(), 1);
    rmSync(file);
    symlinkSync(tmpdir(), join(root, "external"));
    assert.equal(run(), 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("source selection keeps private plans out and checks media, links and heading targets", () => {
  execFileSync("python3", [
    "-I",
    "-c",
    `
import hashlib, runpy, tempfile
from pathlib import Path
from unittest import TestCase

scope=runpy.run_path("deploy/release/scope.py")
allowed=scope["allowed"]
check=TestCase()
for name in ["docs/handoff.md","docs/spec.md","docs/new-plan.md",".env","AGENTS.md","private.txt"]:
    check.assertFalse(allowed(name))
for name in ["README.md","ROADMAP.md","docs/build-mac.md","docs/self-hosting.md","docs/images/posse.mp4","deploy/release/NOTICE.template"]:
    check.assertTrue(allowed(name))

with tempfile.TemporaryDirectory() as work:
    root=Path(work).resolve()
    scope["ROOT"].intersection_update({"README.md"})
    scope["SOURCES"].clear()
    scope["GUIDES"].clear()
    scope["GUIDES"].add("docs/self-hosting.md")
    for required in ("package-lock.json", "deploy/mac/engines/package-lock.json",
                     "mobile/expo/package-lock.json", "src-tauri/Cargo.lock",
                     "public/third-party/bloub.txt", "deploy/release/NOTICE.template"):
        check.assertIn(required, scope["REVIEWED"])
    scope["REVIEWED"].clear()
    scope["REVIEWED"]["docs/self-hosting.md"]=hashlib.sha256(b"# Test page").hexdigest()
    scope["MEDIA"].clear()
    scope["MEDIA"]["docs/images/posse.mp4"]=hashlib.sha256(b"reviewed").hexdigest()
    (root/"docs/images").mkdir(parents=True)
    (root/"docs/images/posse.mp4").write_bytes(b"reviewed")
    (root/"docs/self-hosting.md").write_text("# Test page")
    (root/"README.md").write_text("[guide](docs/self-hosting.md#test-page)")
    names=set(scope["MEDIA"])|scope["GUIDES"]|{"README.md"}
    select=scope["selection"]
    entries=dict.fromkeys(names,"100644")
    check.assertEqual(set(select({**entries,"docs/spec.md":"100644"})),names)
    for extra in ["lab/notes.md","controller/draft.txt","deploy/private.json"]:
        check.assertFalse(allowed(extra))
        with check.assertRaisesRegex(ValueError,"Review new source"):
            select({**entries,extra:"100644"})
    for mode in ["120000","160000"]:
        with check.assertRaisesRegex(ValueError,"regular Git"):
            select({**entries,"README.md":mode})
    with check.assertRaisesRegex(ValueError,"Missing release"):
        select({"README.md":"100644"})
    verify=scope["verify"]
    verify(root,names)
    (root/"docs/self-hosting.md").write_text("# Test page!")
    with check.assertRaisesRegex(ValueError,"modified dependency or notice"):
        verify(root,names)
    (root/"docs/self-hosting.md").write_text("# Test page")
    with check.assertRaisesRegex(ValueError,"private or unreviewed"):
        verify(root,names|{"docs/handoff.md"})
    for link in ["docs/handoff.md", "docs/self-hosting.md#missing", "https://user:fixture@example.test", "file:///tmp/test", "%2e%2e/example.md"]:
        (root/"README.md").write_text("[test]("+link+")")
        with check.assertRaises(ValueError):
            verify(root,names)
    (root/"README.md").write_text("OK")
    (root/"docs/images/posse.mp4").write_bytes(b"other")
    with check.assertRaisesRegex(ValueError,"modified release media"):
        verify(root,names)
`,
  ]);
});

test("Mac checks read deployment targets independently of the SDK and pin Python wheels", () => {
  execFileSync("python3", [
    "-I",
    "-c",
    `
import runpy
from unittest import TestCase
tool = runpy.run_path("lab/mac-native.py")
minimum, version = tool["minimum_version"], tool["version"]
check = TestCase()
check.assertEqual(minimum("cmd LC_BUILD_VERSION   minos 15.0   sdk 27.0"), "15.0")
check.assertEqual(minimum("cmd LC_VERSION_MIN_MACOSX cmdsize 16 version 11.0 sdk 12.0"), "11.0")
check.assertGreater(version("15.0.1"), version(tool["TARGET"]))
check.assertGreater(version("15.10"), version("15.9"))
check.assertEqual(version("15.0.0"), version("15.0"))
check.assertRaises(ValueError, minimum, "sdk 27.0")
`,
  ]);
  const hashes = new Map<string, string>();
  for (const runtime of ["model"]) {
    const lines = readFileSync("deploy/mac/" + runtime + ".txt", "utf8")
      .trim()
      .split("\n");
    for (const line of lines) {
      assert.match(
        line,
        /^[a-z0-9.-]+==[A-Za-z0-9.+-]+ --hash=sha256:[0-9a-f]{64}$/,
      );
      const [version, hash] = line.split(" ");
      if (hashes.has(version)) assert.equal(hashes.get(version), hash);
      hashes.set(version, hash);
    }
  }
  for (const name of ["tokenizers", "python-wheels"]) {
    const data = JSON.parse(
      readFileSync("deploy/mac/" + name + ".json", "utf8"),
    );
    for (const [pkg, entry] of Object.entries<{
      version: string;
      sha256: string;
    }>(name === "tokenizers" ? { tokenizers: data } : data)) {
      assert.equal(
        hashes.get(pkg + "==" + entry.version),
        "--hash=sha256:" + entry.sha256,
      );
    }
  }
});

test("Linux image review rejects missing hashes, duplicate distributions and drift", () => {
  execFileSync("python3", [
    "-I",
    "-c",
    `
from pathlib import Path
import runpy, tempfile
from unittest import TestCase
tool = runpy.run_path("lab/check-linux-lock.py")
read, verify = tool["requirements"], tool["check"]
check = TestCase()
with tempfile.TemporaryDirectory() as work:
    file = Path(work) / "requirements.txt"
    file.write_text("example==1.0\\n")
    check.assertRaises(ValueError, read, file)
    file.write_text(("example==1.0 --hash=sha256:" + "0"*64 + "\\n") * 2)
    check.assertRaises(ValueError, read, file)
rows = [{"name": "cpython", "version": "3.12.16", "bom-ref": "runtime:python"}]
for file, root in [("runtime", "/app/.lab/env/"), ("bootstrap", "/opt/runtime/")]:
    for name, version in read(tool["LOCKS"] / (file+".txt")).items():
        rows.append({"name": name.replace("-", "_"), "version": version, "bom-ref": "pypi:" + root + name})
import json
revision = Path("controller/hermes-revision").read_text().strip()
rows.extend([{"name":"hermes-agent","version":revision,"bom-ref":"source:hermes"},
             {"name":"cpython","version":"3.14.11","bom-ref":"runtime:hermes-python"}])
for k,v in json.loads(Path("deploy/hermes-packages.json").read_text()).items():
    rows.append({"name":k,"version":v,"bom-ref":"pypi:/opt/anybot/engines/hermes-"+revision+"/.venv/"+k})
check.assertEqual(verify(rows), len(rows)-4)
check.assertRaises(ValueError, verify, [r for r in rows if r["bom-ref"]!="source:hermes"])
standard = [r for r in rows if "hermes" not in r["bom-ref"]]
check.assertEqual(verify(standard), len(standard)-4+2)
check.assertRaises(ValueError, verify, standard[:-1])
check.assertRaises(ValueError, verify, rows[:-1] + [dict(rows[-1], version="0.0.0")])
check.assertRaises(ValueError, verify, rows + [rows[1]])
check.assertRaises(ValueError, verify, rows[:-1])
check.assertRaises(ValueError, verify, rows[:1] + rows[2:])
check.assertRaises(ValueError, verify, rows + [dict(rows[1], name="unexpected")])
rows[1]["version"] = "0.0.0"
check.assertRaises(ValueError, verify, rows)
`,
  ]);
});
