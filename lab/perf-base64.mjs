// node --import tsx lab/perf-base64.mjs
// Five 8 MiB decodes per fresh page. The WebKit footprint is the largest
// increase sampled after a decode, not a high-water mark or retained memory.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import { decodeBase64 } from "../ui/base64.ts";

const cases = ["previous", "helper", "fallback"];
function prepare(mode, helper) {
  if (mode === "fallback") delete Uint8Array.fromBase64;
  const decode =
    mode === "previous"
      ? (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
      : helper;
  const size = 8 * 2 ** 20;
  const encoded = btoa("abc\x00\xff\x80\xaa\xee".repeat(size / 8));
  globalThis.run = () => {
    const start = performance.now();
    const bytes = decode(encoded);
    const ms = performance.now() - start;
    if (bytes.length !== size || bytes[0] !== 97 || bytes.at(-1) !== 238)
      throw Error("Wrong file contents");
    return ms;
  };
  globalThis.check = () => {
    const all = String.fromCharCode(
      ...Array.from({ length: 256 }, (_, i) => i),
    );
    if (String.fromCharCode(...decode(btoa(all))) !== all)
      throw Error("Byte mismatch");
    if (decode(" /w\n")[0] !== 255) throw Error("Unpadded input failed");
    for (const bad of ["A", "AA=", "AB=C", "AA==AA==", "_-!!"]) {
      try {
        decode(bad);
      } catch {
        continue;
      }
      throw Error("Accepted malformed input " + bad);
    }
  };
  return typeof Uint8Array.fromBase64 === "function";
}

async function measure(engine, mode, js, usage) {
  const native = await js(`(${prepare})("${mode}", ${decodeBase64})`);
  if (mode === "fallback" && native) throw Error("Couldn't disable fromBase64");
  const base = await usage?.();
  let elapsed = 0,
    cpu = 0,
    footprint = 0;
  for (let i = 0; i < 5; i++) {
    elapsed += await js("run()");
    if (usage) {
      const now = await usage();
      cpu = (now.cpu - base.cpu) * 1000;
      footprint = Math.max(footprint, now.mb - base.mb);
    }
  }
  await js("check()");
  console.log(engine, mode, {
    nativeAvailable: native,
    decodeMs: +elapsed.toFixed(1),
    ...(usage && {
      pageCpuMs: +cpu.toFixed(1),
      sampledMiB: +footprint.toFixed(1),
    }),
  });
}

async function webkit(program, mode) {
  const view = spawn(program, [], { stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: view.stdout })[Symbol.asyncIterator]();
  async function ask(input) {
    view.stdin.write(JSON.stringify(input) + "\n");
    const reply = JSON.parse((await lines.next()).value);
    if (reply.error) throw Error(reply.error);
    return reply.value;
  }
  try {
    await ask({ open: "about:blank" });
    await delay(250);
    await measure(
      "WebKit",
      mode,
      (js) => ask({ js: "return " + js }),
      async () => (await ask({ usage: [] })).page,
    );
  } finally {
    view.stdin.end();
  }
}

if (process.platform === "darwin") {
  const dir = mkdtempSync(join(tmpdir(), "base64-"));
  try {
    const program = join(dir, "perf-view");
    execFileSync("swiftc", ["-O", "lab/perf-view.swift", "-o", program]);
    for (const mode of cases) await webkit(program, mode);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const browser = await chromium.launch({ headless: true });
try {
  for (const rate of [1, 4]) {
    for (const mode of cases) {
      const page = await browser.newPage({ offline: true });
      const session = await page.context().newCDPSession(page);
      await session.send("Emulation.setCPUThrottlingRate", { rate });
      await measure(`Chromium ${browser.version()} ${rate}x`, mode, (js) =>
        page.evaluate(js),
      );
      await page.close();
    }
  }
} finally {
  await browser.close();
}
