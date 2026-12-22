// Offline review inputs only. Do not copy machine paths or package source URLs into reports.
import { rustPackages } from "../deploy/mac/rust-notices.mjs";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const out = resolve("build/inventory");
mkdirSync(out, { recursive: true });
function report(name, data) {
  writeFileSync(
    join(out, name + ".json"),
    JSON.stringify(data, null, 2) + "\n",
  );
  console.log(name, data.components.length, "components");
}
function run(command, args, options = {}) {
  return JSON.parse(
    execFileSync(command, args, { maxBuffer: 32 * 1024 ** 2, ...options }),
  );
}

for (const [name, dir] of [
  ["app", "."],
  ["expo", "mobile/expo"],
  ["engines", "deploy/mac/engines"],
]) {
  const temp = mkdtempSync(join(tmpdir(), "personal-ai-bom-"));
  try {
    const manifest = read(join(dir, "package.json"));
    const lock = read(join(dir, "package-lock.json"));
    // npm needs a version to form the root package URL. Leave source files untouched.
    manifest.name ??= lock.name;
    manifest.version ??= read("src-tauri/tauri.conf.json").version;
    lock.version = lock.packages[""].version = manifest.version;
    writeFileSync(join(temp, "package.json"), JSON.stringify(manifest));
    writeFileSync(join(temp, "package-lock.json"), JSON.stringify(lock));
    report(
      name,
      run(
        "npm",
        ["sbom", "--offline", "--package-lock-only", "--sbom-format=cyclonedx"],
        { cwd: temp },
      ),
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
report("mac-rust", {
  components: rustPackages().map(({ name, version, license }) => ({
    name,
    version,
    license,
  })),
});
const pythonRoot = existsSync(".lab/mac-python/model")
  ? ".lab/mac-python"
  : ".lab";
const hermes = join(
  process.env.HOME,
  ".local/share/anybot/engines",
  "hermes-" + readFileSync("controller/hermes-revision", "utf8").trim(),
  ".venv",
);
for (const [name, runtime] of [
  ...(existsSync(hermes) ? [["hermes-python", hermes]] : []),
  ["model-python", "model"],
])
  report(name, {
    components: run(resolve(pythonRoot, runtime, "bin/python"), [
      "-I",
      "-c",
      `
import json, hashlib, runpy
from pathlib import Path
reviewed = json.loads(Path("deploy/release/license-texts.json").read_text())
wheels = runpy.run_path("deploy/mac/python-notices.py")["WHEELS"]
from importlib.metadata import distributions
rows = []
for package in distributions():
    meta = package.metadata
    license = meta.get("License-Expression") or meta.get("License") or ""
    classifiers = [c for c in meta.get_all("Classifier", []) if c.startswith("License ::")]
    notices = [f for f in package.files or [] if f.name.upper().startswith(("LICENSE", "COPYING", "NOTICE"))]
    files = sorted({f.name for f in notices})
    evidence = {f.name:hashlib.sha256(f.locate().read_bytes()).hexdigest() for f in notices if f.locate().is_file()}
    matches = {reviewed.get(h) for h in evidence.values()}
    short = license if license and license.upper() != "UNKNOWN" and len(license)<150 and "\\n" not in license else None
    detected = next(iter(matches)) if len(matches)==1 else None
    source = None
    wheel = wheels.get(meta["Name"])
    if wheel and package.version == wheel["version"]:
        for name, entry in wheel["files"].items():
            expected = entry["sha256"]
            if hashlib.sha256(package.locate_file(name).read_bytes()).hexdigest() != expected:
                raise ValueError("Unexpected wheel contents: " + name)
        source = wheel["source"]
        detected = wheel["license"]
    rows.append(dict(source=source, name=meta["Name"], version=package.version,
                     license=short or detected, evidence=evidence,
                     classifiers=classifiers, notices=files))
print(json.dumps(sorted(rows, key=lambda row: row["name"].lower())))
`,
    ]),
  });
