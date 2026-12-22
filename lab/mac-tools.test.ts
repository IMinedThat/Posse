import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { hubCache } from "../controller/models.ts";

test("Mac source discovery follows the downloader's cache overrides", () => {
  assert.equal(hubCache({}), join(homedir(), ".cache/huggingface/hub"));
  const env = { XDG_CACHE_HOME: "/external drive" };
  assert.equal(hubCache(env), join(env.XDG_CACHE_HOME, "huggingface", "hub"));
  const home = { ...env, HF_HOME: "~/models" };
  assert.equal(hubCache(home), join(homedir(), "models", "hub"));
  const legacy = { ...home, HUGGINGFACE_HUB_CACHE: "$XDG_CACHE_HOME/cache" };
  assert.equal(hubCache(legacy), "/external drive/cache");
  assert.equal(
    hubCache({ ...legacy, HF_HUB_CACHE: "${XDG_CACHE_HOME}/other" }),
    "/external drive/other",
  );
});

test(
  "Native staging rejects altered archives, linked entries, substituted binaries and missing notices",
  { skip: process.platform === "win32" },
  () => {
    execFileSync("python3", [
      "-I",
      "-c",
      `
from pathlib import Path
import runpy, tempfile, tarfile, hashlib
from unittest import TestCase

tools = runpy.run_path("deploy/mac/tools.py")
test = TestCase()
with tempfile.TemporaryDirectory() as temp:
    root = Path(temp)
    cached = root / "cache"
    cached.write_bytes(b"partial")
    with test.assertRaisesRegex(ValueError, "Unexpected"):
        tools["archive"]("unused", cached, "0"*64)
    with tarfile.open(cached, "w") as archive:
        link = tarfile.TarInfo("tool")
        link.type = tarfile.SYMTYPE
        link.linkname = "unexpected"
        archive.addfile(link)
    with test.assertRaisesRegex(ValueError, "regular file"):
        tools["extract"](cached, {"tool":root/"copied"})
    test.assertFalse((root/"copied").exists())
    for name in tools["FILES"]:
        file = root/name
        file.parent.mkdir(parents=True, exist_ok=True)
        if name.startswith("third-party/"):
            file.write_bytes((tools["NOTICES"]/file.name).read_bytes())
        else:
            file.write_bytes(b"fixture")
            tools["FILES"][name] = hashlib.sha256(b"fixture").hexdigest()
    (root/"bin/codex").write_bytes(b"fake")
    with test.assertRaisesRegex(ValueError,"Codex"):
        tools["verify"](root)
    for leaf in ("LICENSE", "mcp-grafana"):
        path = root / ".lab/providers" / leaf
        path.write_bytes(b"changed")
        with test.assertRaisesRegex(ValueError, leaf):
            tools["verify"](root, signed=leaf == "LICENSE")
        path.write_bytes(b"fixture")
    (root/"third-party/Codex-NOTICE.txt").unlink()
    with test.assertRaisesRegex(ValueError,"NOTICE"):
        tools["verify"](root, signed=True)
`,
    ]);
  },
);
