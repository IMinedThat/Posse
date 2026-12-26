// The card of an email in Chromium and in the webview of the Mac app, neither of
// them on screen. mail-editor.mjs and mail-composer.mjs use this. Nothing in it
// can reach a mailbox.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { build } from "vite";

const mac = process.platform === "darwin";

// Both get the same small set of commands, so they have to pass the same checks.
async function inChromium(file) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 760, height: 900 } });
  await page.goto(pathToFileURL(file).href);
  return {
    name: "Chromium",
    js: (code) => page.evaluate(`(async () => { ${code} })()`),
    key: (key, ...mods) =>
      page.keyboard.press(
        [...mods.map((m) => (m === "Meta" && !mac ? "Control" : m)), key].join(
          "+",
        ),
      ),
    type: (text) => page.keyboard.type(text),
    shot: (path) => page.screenshot({ path }),
    async mouse(kind, x, y, count = 1) {
      await page.mouse.move(x, y);
      await page.mouse[kind]({ clickCount: count });
    },
    close: () => browser.close(),
  };
}
const codes = {
  b: 11, i: 34, x: 7, z: 6, a: 0, k: 40, u: 32, 7: 26, 8: 28,
  Enter: 36, Tab: 48, Backspace: 51, Escape: 53,
  ArrowLeft: 123, ArrowRight: 124,
}; // prettier-ignore
const signs = {
  Enter: "\r", Tab: "\t", Backspace: "\u007f", Escape: "\u001b",
  ArrowLeft: "\uf702", ArrowRight: "\uf703",
}; // prettier-ignore
async function inWebKit(file, dir) {
  const program = dir + "/webview";
  execFileSync("swiftc", ["lab/mail-editor.swift", "-o", program], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  const child = spawn(program, [file], { stdio: ["pipe", "pipe", "ignore"] });
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  const ask = async (command) => {
    child.stdin.write(JSON.stringify(command) + "\n");
    const { value: line } = await lines.next();
    const { value, error } = JSON.parse(line);
    if (error) throw Error(error);
    return value;
  };
  const js = (code) => ask({ js: code });
  // The page hears a key after the program has sent it.
  const heard = () => js("await new Promise((ok) => setTimeout(ok, 40))");
  const menu = async (item) => {
    await ask({ menu: item });
    await heard();
  };
  const key = async (name, ...mods) => {
    if (name === "a" && mods[0] === "Meta") return menu("Select All");
    await ask({ code: codes[name] ?? 0, text: signs[name] ?? name, mods });
    await heard();
  };
  for (let i = 0; i < 100; i++) {
    if (await js("return !!window.posse").catch(() => false)) break;
    await new Promise((ok) => setTimeout(ok, 100));
  }
  return {
    name: "WebKit",
    js,
    key,
    menu,
    shot: (path) => ask({ shot: path }),
    async type(text) {
      for (const letter of text) await key(letter);
    },
    async mouse(kind, x, y, count = 1) {
      await ask({ mouse: kind, x, y, count });
      await heard();
    },
    async close() {
      child.stdin.end();
      child.kill();
    },
  };
}

export async function buildMail(dir, input) {
  await build({
    configFile: false,
    publicDir: false,
    logLevel: "error",
    define: { "process.env.NODE_ENV": '"production"' },
    build: {
      outDir: dir,
      emptyOutDir: false,
      cssCodeSplit: false,
      rollupOptions: {
        input,
        output: {
          format: "iife",
          entryFileNames: "page.js",
          assetFileNames: "page[extname]",
        },
      },
    },
  });
  const file = dir + "/index.html";
  writeFileSync(
    file,
    `<!doctype html><html lang="en" data-appearance="dark"><meta charset="utf-8"><link rel="stylesheet" href="page.css"><body><div id="root"></div><script src="page.js"></script></body></html>`,
  );
  return file;
}

function controls(app) {
  const { js } = app;
  const wait = (ms) => js(`await new Promise((ok) => setTimeout(ok, ${ms}))`);
  const until = async (code, what) => {
    for (let i = 0; i < 60; i++) {
      if (await js(`return !!(${code})`)) return;
      await wait(50);
    }
    assert.fail(`${what}: ${await js("return document.body.innerText")}`);
  };
  const button = (name) =>
    `[...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent.trim()) === ${JSON.stringify(name)})`;
  const picture = async (what) => {
    const out = process.env.MAIL_SHOTS;
    if (out) await app.shot(`${out}/${app.name.toLowerCase()}-${what}.png`);
  };
  return { wait, until, button, picture };
}

// Runs a check in each of them, or only in the one that is wanted.
export async function onCard(check, wanted = process.argv[2]) {
  const dir = mkdtempSync(tmpdir() + "/mail-editor-");
  try {
    const runners = [
      ["chromium", inChromium],
      ...(mac ? [["webkit", inWebKit]] : []),
    ];
    if (wanted && !runners.some(([name]) => name === wanted))
      throw Error("Unknown browser: " + wanted);
    const file = await buildMail(dir, "lab/mail-editor-page.tsx");
    // One after the other, so a slow computer doesn't fail them.
    for (const [name, open] of runners) {
      if (wanted && wanted !== name) continue;
      const app = await open(file, dir);
      try {
        await check({ ...app, ...controls(app) });
      } finally {
        await app.close();
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
