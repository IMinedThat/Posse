// Build an offline notice index for the locked target, including build tools.
// Keep individual attributions intact. Deduplicate byte-identical texts only.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  lstatSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export function rustPackages() {
  const local = resolve(".lab/cargo");
  const env = !existsSync(join(local, "bin/cargo"))
    ? process.env
    : {
        ...process.env,
        CARGO_HOME: local,
        RUSTUP_HOME: resolve(".lab/rustup"),
        PATH: join(local, "bin") + ":" + process.env.PATH,
      };
  const tree = JSON.parse(
    execFileSync(
      "cargo",
      [
        "metadata",
        "--offline",
        "--locked",
        "--format-version",
        "1",
        "--manifest-path",
        "src-tauri/Cargo.toml",
        "--filter-platform",
        "aarch64-apple-darwin",
      ],
      { env, maxBuffer: 32 * 1024 ** 2 },
    ),
  );
  return tree.packages
    .filter((p) => p.source)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
const fallback = resolve("deploy/release/notices");
const objcRevisions = new Set([
  "b4167b582b2f75f9a1be75495c41b765344fd03c",
  "8852b424193ca41602281b3d7540d7c8ed51e49a",
  "d7d2fa23ceaa5e6096c923b081040e5d81b3b9df",
  "7b1abfd750a2cacaea71d6a56ecfb83cb7de560b",
  "8d214f5477365ffcbcbb7de058c86ed9a518efb7",
]);

function documents(p) {
  const dir = dirname(p.manifest_path);
  const files = readdirSync(dir)
    .filter((name) => /^(licen[cs]e|notice|copyright|copying)/i.test(name))
    .sort()
    .map((name) => join(dir, name));
  if (files.length) return files;
  const rev = JSON.parse(readFileSync(join(dir, ".cargo_vcs_info.json"))).git
    .sha1;
  if (
    p.repository === "https://github.com/madsmtm/objc2" &&
    objcRevisions.has(rev) &&
    p.license.includes("MIT")
  )
    return [join(fallback, "objc2.md"), join(fallback, "MIT-terms.txt")];
  if (
    p.name === "alloc-stdlib" &&
    rev === "0a81fd6928ea3b33c8cd484aa4575d50ffb98012"
  )
    return [join(fallback, "alloc-stdlib.txt")];
  if (
    p.name === "selectors" &&
    rev === "34d25f741765a0bdb894f8271852e633299352d8"
  )
    return [join(fallback, "MPL-2.0.txt")];
  throw Error("Review missing crate notices for " + p.name + " " + p.version);
}
export function render(packages) {
  const texts = new Map();
  const lines = [
    "Posse · Mac Rust dependency notices",
    "Includes build-time dependencies and optional licensing alternatives.",
    "For MPL-2.0 components, obtain the corresponding source under MPL-2.0",
    "from each versioned crates.io link below using Download crate.",
    "",
  ];
  for (const p of packages) {
    const refs = documents(p).map((file) => {
      if (!lstatSync(file).isFile())
        throw Error("Expected a regular license document");
      const body = new TextDecoder("utf-8", { fatal: true }).decode(
        readFileSync(file),
      );
      if (!body.trim() || body.includes("\0"))
        throw Error("Invalid notice for " + p.name);
      if (!texts.has(body)) texts.set(body, texts.size + 1);
      return texts.get(body);
    });
    lines.push(
      p.name +
        " " +
        p.version +
        " (" +
        p.license +
        ") · " +
        refs.join(", ") +
        " · https://crates.io/crates/" +
        p.name +
        "/" +
        p.version,
    );
  }
  for (const [text, n] of texts) lines.push("", "----- " + n + " -----", text);
  return lines.join("\n") + "\n";
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const [, , mode, dir] = process.argv;
  const file = join(dir, "third-party/rust-notices.txt");
  const packages = rustPackages();
  const expected = render(packages);
  if (mode === "--stage") writeFileSync(file, expected, { flag: "wx" });
  else if (mode !== "--verify")
    throw Error("Use --stage or --verify with a resource folder");
  if (!lstatSync(file).isFile() || readFileSync(file, "utf8") !== expected)
    throw Error("Rust notice inventory mismatch");
  console.log("Matched notices for", packages.length, "locked Rust components");
}
