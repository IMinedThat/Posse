// The Mac controller runs TypeScript directly. Vite's bundle has separate notices.
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";

const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const roots = ["embedded-postgres", "pg", "pg-boss", "ipaddr.js", "tsx"];
const engineRoots = ["@google/gemini-cli", "opencode-ai"];
const platformPackages = new Map([
  ["@esbuild/darwin-arm64", "esbuild"],
  ["@lydell/node-pty-darwin-arm64", "@lydell/node-pty"],
  ["opencode-darwin-arm64", "opencode-ai"],
]);

// Both runtime trees are currently flat. A newly nested dependency requires review.
export function runtime(packages, entries) {
  const included = new Set();
  function visit(name, optional = false) {
    if (included.has(name)) return;
    const key = "node_modules/" + name;
    const pkg = packages[key];
    if (!pkg && optional) return;
    if (
      !pkg?.version ||
      !pkg.integrity ||
      !/^(@[\w.-]+\/)?[\w.-]+$/.test(name) ||
      name === ".." ||
      name === "."
    )
      throw Error("Missing locked runtime package " + name);
    if (
      optional &&
      ((pkg.os && !pkg.os.includes("darwin")) ||
        (pkg.cpu && !pkg.cpu.includes("arm64")))
    )
      return;
    if (Object.keys(packages).some((k) => k.startsWith(key + "/node_modules/")))
      throw Error("Review nested runtime package " + name);
    included.add(name);
    for (const dep of Object.keys(pkg.dependencies ?? {})) visit(dep);
    for (const dep of Object.keys(pkg.optionalDependencies ?? {})) {
      if (!packages["node_modules/" + dep])
        throw Error("Missing optional dependency in lock " + dep);
      visit(dep, true);
    }
    for (const dep of Object.keys(pkg.peerDependencies ?? {}))
      visit(dep, !!pkg.peerDependenciesMeta?.[dep]?.optional);
  }
  entries.forEach((name) => visit(name));
  return [...included].sort();
}

function directories(base) {
  const names = [];
  for (const n of readdirSync(base)) {
    if (n === ".bin" || n === ".package-lock.json") continue;
    if (!lstatSync(join(base, n)).isDirectory())
      throw Error("Unexpected module entry " + n);
    if (n.startsWith("@"))
      for (const child of readdirSync(join(base, n)))
        names.push(n + "/" + child);
    else names.push(n);
  }
  return names.sort();
}

export function inventory(base, packages, entries) {
  const names = runtime(packages, entries);
  const actual = directories(base);
  if (JSON.stringify(actual) !== JSON.stringify(names))
    throw Error(
      "Unexpected runtime tree, extra: " +
        actual.filter((n) => !names.includes(n)) +
        " missing: " +
        names.filter((n) => !actual.includes(n)),
    );
  return names.map((name) => {
    const dir = join(base, name);
    if (!lstatSync(dir).isDirectory() || existsSync(join(dir, "node_modules")))
      throw Error("Unexpected runtime layout " + name);
    const pkg = read(join(dir, "package.json"));
    const lock = packages["node_modules/" + name];
    if (
      pkg.version !== lock.version ||
      pkg.name !== name ||
      pkg.license !== lock.license
    )
      throw Error("Runtime metadata mismatch " + name);
    let owner = name;
    if (platformPackages.has(name)) {
      owner = platformPackages.get(name);
      const parent = packages["node_modules/" + owner];
      if (
        !names.includes(owner) ||
        parent.version !== pkg.version ||
        parent.optionalDependencies?.[name] !== pkg.version
      )
        throw Error("Review platform attribution " + name);
    }
    const source = join(base, owner);
    const files = readdirSync(source)
      .filter((file) => /^(licen[cs]e|notice|copying)([.-]|$)/i.test(file))
      .sort();
    if (["pgpass", "pg-types"].includes(name)) files.push("README.md");
    if (name === "node-pty") files.push("deps/winpty/LICENSE");
    if (!files.length) throw Error("Review missing terms " + name);
    const notices = files.map((file) => {
      const path = join(source, file);
      if (!lstatSync(path).isFile()) throw Error("Invalid notice " + name);
      let text = readFileSync(path, "utf8").trim();
      if (file === "README.md")
        text = text.match(/^## license\s+([\s\S]+)/im)?.[1] ?? "";
      if (!text || text.includes("\0")) throw Error("Empty notice " + name);
      return {
        file: owner + "/" + file,
        sha256: createHash("sha256").update(text).digest("hex"),
        text,
      };
    });
    return {
      name,
      version: pkg.version,
      license: pkg.license ?? null,
      integrity: lock.integrity,
      notices,
    };
  });
}

export function verifyTerms(items, expected) {
  const names = new Set(items.map((item) => item.name));
  const seen = new Set();
  for (const item of items)
    for (const { file, sha256 } of item.notices) {
      if (expected[file] !== sha256)
        throw Error("Review changed notice " + file);
      seen.add(file);
    }
  for (const file of Object.keys(expected)) {
    const owner = file
      .split("/")
      .slice(0, file.startsWith("@") ? 2 : 1)
      .join("/");
    if (names.has(owner) && !seen.has(file))
      throw Error("Missing packaged notice " + file);
  }
}

function main(mode, res) {
  const packages = read("package-lock.json").packages;
  const base = join(res, "node_modules");
  if (mode === "--copy") {
    mkdirSync(base);
    for (const name of runtime(packages, roots)) {
      cpSync(join("node_modules", name), join(base, name), {
        recursive: true,
        verbatimSymlinks: true,
      });
    }
    return;
  }
  if (!["--stage", "--verify"].includes(mode))
    throw Error("Expected --copy, --stage or --verify");
  const app = inventory(base, packages, roots);
  const engineDir = join(res, ".lab/engines/node_modules");
  const engines = existsSync(engineDir)
    ? inventory(
        engineDir,
        read("deploy/mac/engines/package-lock.json").packages,
        engineRoots,
      )
    : [];
  const pg = app.find((pkg) => pkg.name === "@embedded-postgres/darwin-arm64");
  if (pg?.version !== "19.0.0-beta.20")
    throw Error("Review bundled PostgreSQL version");
  const postgres = readFileSync(
    "deploy/release/notices/PostgreSQL-19.txt",
    "utf8",
  );
  verifyTerms([...app, ...engines], read("deploy/mac/npm-terms.json"));
  const out = join(res, "third-party/npm-notices.json");
  const data = JSON.stringify({ app, engines, postgres }, null, 2) + "\n";
  if (mode === "--stage") writeFileSync(out, data);
  else if (data !== readFileSync(out, "utf8"))
    throw Error("Packaged npm notices differ");
  console.log(
    "Mac npm inventory:",
    app.length,
    "controller packages,",
    engines.length,
    "engine packages",
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  main(process.argv[2], process.argv[3]);
