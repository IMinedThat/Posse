// Run with node --test lab/interaction-controls.mjs. No controller or server.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { chromium } from "playwright";

const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: "jsx",
    contents: `
      import { createRoot } from "react-dom/client";
      import { ModelPicker } from "./ui/model-picker.tsx";
      import { Plot } from "./ui/plot.tsx";
      import { PointStage } from "./ui/point-stage.tsx";
      import { PointPicture } from "./ui/point-picture.tsx";
      import { Region } from "./ui/region.tsx";
      import { useDockRoom } from "./ui/screen.tsx";
      import { Teach } from "./ui/teach.tsx";
      import { useTeaching } from "./ui/teaching.ts";
      import { Personalization } from "./ui/settings-memory.tsx";
      import { Discussion } from "./ui/rooms.tsx";
      import { Work, Sandbox } from "./ui/workspace.tsx";
      import { SettingsMenu } from "./ui/settings.tsx";
      import { useState } from "react";
      function Editor({ steps }) {
        const [skill, change] = useState({ id: "one", name: "Example", steps, version: 1 });
        return <Teach name="Example" skill={skill} change={change} insert={s => window.used = s.steps} />;
      }
      function Lesson() {
        window.lesson = useTeaching("sample");
        return <output>{lesson.skill?.id}</output>;
      }
      function Dock() { return <output>{String(useDockRoom())}</output>; }
      const root = createRoot(document.querySelector("main"));
      window.mount = (Component, props) => root.render(<Component bot="sample" name="Sample" {...props} />);
      window.controls = { ModelPicker, Plot, Region, PointPicture, PointStage, Dock, Editor, Lesson, Personalization, Discussion, Work, Sandbox, SettingsMenu };
      window.calls = [];
      window.fetch = async (_, { body }) => {
        const input = JSON.parse(body);
        calls.push(input);
        return window.answer(input);
      };
    `,
  },
  jsx: "automatic",
  tsconfig: "tsconfig.json",
  loader: { ".css": "empty" },
  banner: { js: "const emptyGlob = () => ({});" },
  define: {
    __ANY_BOT_VERSION__: '"test"',
    "import.meta.glob": "emptyGlob",
    "process.env.NODE_ENV": '"production"',
  },
  bundle: true,
  write: false,
});
const browser = await chromium.launch();
after(() => browser.close());

async function fixture(t, setup) {
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  t.after(() => page.close());
  page.setDefaultTimeout(3000);
  await page.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<main data-live></main>",
    }),
  );
  await page.goto("https://fixture.invalid/");
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  await page.evaluate(setup);
  return page;
}

async function picker(t) {
  return fixture(t, () => {
    localStorage.setItem(
      "anybot.favorite-models",
      JSON.stringify(Array.from({ length: 50 }, (_, i) => "none:old" + i)),
    );
    window.answer = ({ op }) =>
      Response.json(
        op === "accounts"
          ? { subscription: true, keys: {} }
          : { models: [{ id: "remote", name: "Sample remote" }] },
      );
    mount(controls.ModelPicker, {
      now: { auto: true, options: [{ id: "sample", installed: true }] },
      refresh() {},
    });
  });
}

test("search privacy follows the highlighted model across providers", async (t) => {
  const page = await picker(t);
  const search = page.locator("input").first();
  await search.fill("sample");
  await page.locator('[data-model="remote"]').waitFor();
  const note = page.locator(".model-note");
  assert.match(await note.innerText(), /Local AI/);
  await search.press("ArrowDown");
  assert.match(await note.innerText(), /Sent to OpenAI/);
  await search.press("ArrowUp");
  assert.match(await note.innerText(), /Local AI/);
});

test("a new favorite is within the persisted limit", async (t) => {
  const page = await picker(t);
  await page.locator(".favor").first().click();
  const saved = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("anybot.favorite-models")),
  );
  assert.equal(saved.length, 50);
  assert.ok(saved.includes("none:auto"));
});

test("toggling chart values leaves a follow-up form unsent", async (t) => {
  const page = await fixture(t, () => {
    const form = document.createElement("form");
    document.body.append(form);
    form.append(document.querySelector("main"));
    window.submitted = false;
    form.onsubmit = () => {
      window.submitted = true;
      return false;
    };
    mount(controls.Plot, { source: '[{"label":"A","value":2}]' });
  });
  await page.getByText("Show values").click();
  await page.getByText("Show chart").click();
  assert.equal(await page.evaluate(() => window.submitted), false);
});

test("Enter applies the same bounded cover preview made with arrows", async (t) => {
  const page = await fixture(t, () => {
    mount(controls.PointStage, {
      tool: "cover",
      covers: [],
      source: "",
      cover: (area) => (window.area = area),
    });
  });
  await page.addStyleTag({
    content: ".point-stage {width: 100px; height: 100px}",
  });
  const stage = page.locator(".point-stage");
  for (let i = 0; i < 5; i++) await stage.press("ArrowRight");
  const x = await page
    .locator(".point-cover-draft")
    .evaluate((el) => el.style.left);
  await stage.press("Enter");
  assert.deepEqual(await page.evaluate(() => window.area), {
    x: 0.76,
    y: 0.5,
    w: 0.24,
    h: 0.24,
  });
  assert.equal(x, "76%");
  assert.equal(await page.locator(".point-cover-draft").count(), 0);
});

test("fractional selection only attaches fully enclosed pixels", async (t) => {
  const page = await fixture(t, () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 100;
    mount(controls.Region, {
      frame: canvas.toDataURL(),
      attach: async (file) => {
        const { width, height } = await createImageBitmap(file);
        window.size = [width, height];
      },
    });
  });
  const image = page.getByRole("img");
  const { x, y, width } = await image.boundingBox();
  const move = (p) => page.mouse.move(x + width * p, y + width * p);
  await move(0.407);
  await page.mouse.down();
  await move(0.106);
  await page.mouse.up();
  await page.getByText("Attach selection").click();
  await page.waitForFunction(() => window.size);
  assert.deepEqual(await page.evaluate(() => window.size), [29, 29]);
});

test("docking leaves room for the default roster, a rail or a custom width", async (t) => {
  const page = await fixture(t, () => mount(controls.Dock));
  const check = async (width, expected) => {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    await page.waitForFunction(
      (value) =>
        document.querySelector("output")?.textContent === String(value),
      expected,
    );
  };
  await check(1020, true);
  await check(960, false);
  await page
    .locator("main")
    .evaluate((el) => el.style.setProperty("--left-width", "208px"));
  await check(960, true);
  await page.locator("main").evaluate((el) => {
    el.style.removeProperty("--left-width");
    el.dataset.rail = "true";
  });
  await check(960, true);
  await check(900, false);
});

test("identical saved tasks resume only their own drafts", async (t) => {
  const page = await fixture(t, () => mount(controls.Lesson));
  await page.locator("output").waitFor({ state: "attached" });
  const task = { name: "Example", steps: "Original", version: 1, id: "one" };
  await page.evaluate((s) => lesson.open(s), task);
  await page.evaluate((s) => lesson.change({ ...s, steps: "Edited" }), task);
  await page.evaluate((s) => lesson.open({ ...s, id: "two" }), task);
  assert.deepEqual(await page.evaluate(() => lesson.skill), {
    ...task,
    id: "two",
  });
  await page.evaluate((s) => lesson.open(s), task);
  assert.equal(await page.evaluate(() => lesson.skill.steps), "Edited");
});

test("leading blank lines cannot move the first step off the list", async (t) => {
  const page = await fixture(t, () =>
    mount(controls.Editor, { steps: "\nA\n\nB" }),
  );
  assert.ok(await page.locator('[data-do="up"]').first().isDisabled());
  await page.locator('[data-do="down"]').first().click();
  assert.equal(await page.locator("li textarea").first().inputValue(), "B");
});

test("editing as text exposes pending steps and respects deletion", async (t) => {
  const page = await fixture(t, () => mount(controls.Editor, { steps: "A" }));
  await page.getByLabel("Add a step").fill("B");
  await page.getByText("Edit as text").click();
  const text = page.getByLabel("Steps", { exact: true });
  assert.equal(await text.inputValue(), "A\nB");
  await text.fill("C");
  await page.getByText("More options").click();
  await page.getByText("Use once without saving").click();
  assert.equal(await page.evaluate(() => window.used), "C");
});

test("only successful imports replace a pending step", async (t) => {
  const page = await fixture(t, () => mount(controls.Editor, { steps: "A" }));
  const next = page.getByLabel("Add a step");
  await next.fill("B");
  await page.getByText("More options").click();
  const upload = (content) =>
    page.locator('input[type="file"]').setInputFiles({
      name: "steps.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(content),
    });
  await upload("");
  await page.getByRole("alert").waitFor();
  assert.equal(await next.inputValue(), "B");
  await upload("Imported instructions");
  await page.getByRole("alert").waitFor({ state: "hidden" });
  assert.equal(await next.inputValue(), "");
  await page.getByText("Use once without saving").click();
  assert.equal(await page.evaluate(() => window.used), "Imported instructions");
});

test("preference changes skip imported duplicates without losing other selected notes", async (t) => {
  const page = await fixture(t, () => {
    window.answer = () => Response.json({ memory: "", identity_revision: 1 });
    mount(controls.Personalization, {
      bots: [{ id: "sample", name: "Sample" }],
      active: "sample",
    });
  });
  const notes = "Reply language · English\nOther note";
  await page.getByText("Import memory").click();
  await page.getByLabel("Notes to import").fill(notes);
  await page.getByText("Review notes").click();
  for (const checkbox of await page.getByRole("checkbox").all())
    await checkbox.check();
  await page
    .getByRole("combobox", { name: /Reply language/ })
    .selectOption("English");
  await page.getByText("Save memory").click();
  assert.equal(await page.evaluate(() => calls.at(-1).value), notes);
});

test("discussion deletion reads again only on failure", async (t) => {
  const page = await fixture(t, () => {
    window.answer = ({ op }) =>
      op === "delete" && !window.retry
        ? new Response(null, { status: 409 })
        : Response.json([]);
    mount(controls.Discussion, {
      panel: true,
      room: { name: "Sample", id: "one", members: [] },
      bots: [],
      draft: { text: "", target: "" },
      edit() {},
      leave() {
        window.left = true;
      },
      refresh() {
        window.refreshed = true;
      },
    });
  });
  await page.getByText("Delete group chat").click();
  const confirm = page.getByText("Delete permanently");
  await confirm.click();
  await page.waitForFunction(
    () => calls.at(-1).op === "read" && calls.length >= 3,
  );
  await page.evaluate(() => (window.retry = true));
  await confirm.click();
  await page.waitForFunction(() => window.left && window.refreshed);
  assert.equal(await page.evaluate(() => calls.at(-1).op), "delete");
});

test("a pending signing key stays with its requested source", async (t) => {
  const page = await fixture(t, () => {
    window.answer = ({ op }) =>
      op === "list"
        ? Response.json({ pending: [], sources: [] })
        : new Promise(
            (resolve) =>
              (window.finish = () => resolve(Response.json({ key: "sample" }))),
          );
    mount(controls.Work);
  });
  await page.getByText("Manage incoming messages").click();
  await page.getByText("Create signing key").click();
  const source = page.getByLabel("Source");
  assert.ok(await source.isDisabled());
  await page.evaluate(() => window.finish());
  await page.locator("code").first().waitFor();
  assert.match(await page.locator("code").first().innerText(), /kind=mail/);
  await source.selectOption("webhook");
  assert.equal(await page.locator("code").count(), 0);
});

test("install and run results keep unrelated command edits", async (t) => {
  const page = await fixture(t, () => {
    const box = { running: true, files: ["sample.deb"] };
    window.answer = ({ op }) =>
      op === "status"
        ? Response.json(box)
        : new Promise(
            (resolve) =>
              (window.finish = () =>
                resolve(Response.json({ ...box, code: 0, output: "done" }))),
          );
    mount(controls.Sandbox);
  });
  const command = page.getByLabel("Command");
  const run = page.getByText("Run", { exact: true });
  const finish = async () => {
    await page.evaluate(() => window.finish());
    await page.locator("button:enabled").first().waitFor();
  };
  await command.fill("one");
  await page.getByText("Install locally").click();
  await finish();
  assert.equal(await command.inputValue(), "one");
  await run.click();
  await command.fill("two");
  await finish();
  assert.equal(await command.inputValue(), "two");
  await run.click();
  await finish();
  assert.equal(await command.inputValue(), "");
});

test("About checks once per poll and shares manual update results", async (t) => {
  const page = await fixture(t, () => {});
  await page.clock.install();
  await page.evaluate(() => {
    const info = { available: true, state: "current", auto: false };
    window.answer = ({ op, on }) => {
      if (op === "automatic") info.auto = on;
      if (op === "check") info.checked = Date.now();
      return Response.json(info);
    };
    mount(controls.SettingsMenu, { section: "About", bots: [], options: {} });
  });
  const check = page.getByText("Check now");
  await check.waitFor();
  assert.deepEqual(await page.evaluate(() => calls), [{ op: "status" }]);
  await page.clock.fastForward(60000);
  const automatic = page.getByRole("switch");
  await automatic.click();
  await page.getByRole("switch", { checked: true }).waitFor();
  await check.click();
  await page.getByText("You have the newest version.").waitFor();
  assert.deepEqual(await page.evaluate(() => calls), [
    { op: "status" },
    { op: "status" },
    { op: "automatic", on: true },
    { op: "check" },
  ]);
});

test("update controls report HTTP failures and distinguish a busy restart", async (t) => {
  const page = await fixture(t, () => {
    window.answer = ({ op }) =>
      op === "status" ||
      (window.ready && op === "check") ||
      (window.canRestart && op === "restart")
        ? Response.json({
            available: true,
            state: window.ready ? "ready" : "current",
            auto: false,
          })
        : new Response(null, { status: op === "restart" ? 423 : 503 });
    mount(controls.SettingsMenu, { section: "About", bots: [], options: {} });
  });
  const check = page.getByText("Check now");
  await check.waitFor();
  for (const button of [check, page.getByRole("switch")]) {
    await button.click();
    await page
      .getByRole("status")
      .filter({ hasText: /Try again/ })
      .waitFor();
  }
  await page.evaluate(() => (window.ready = true));
  await check.click();
  await page.getByText("Restart", { exact: true }).click();
  await page
    .getByRole("status")
    .filter({ hasText: /still working/ })
    .waitFor();
  await page.evaluate(() => (window.canRestart = true));
  await page.getByText("Restart", { exact: true }).click();
  assert.ok(await page.getByText("Restarting…").isDisabled());
  assert.equal(
    await page.evaluate(
      () => calls.filter(({ op }) => op === "restart").length,
    ),
    2,
  );
});

test("window movement survives later sidebar animations", async (t) => {
  const page = await fixture(t, () => {
    document.querySelector("main").innerHTML = '<div role="dialog"></div>';
  });
  for (const sheet of ["window", "sidebar"])
    await page.addStyleTag({
      content: await readFile("ui/" + sheet + ".css", "utf8"),
    });
  const dialog = page.getByRole("dialog");
  await dialog.evaluate((el) => (el.style.animationDuration = "100s"));
  assert.match(
    await dialog.evaluate(
      (el) => el.getAnimations()[0].effect.getKeyframes()[0].transform,
    ),
    /translateY\(4px\)/,
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(
    await dialog.evaluate((el) => getComputedStyle(el).animationName),
    "none",
  );
});

test("capture history keeps questions while releasing old pictures", async (t) => {
  const page = await fixture(t, () => {
    window.fetch = async () => Response.json({ id: "picture" });
    const turns = [];
    window.files = [];
    mount(controls.PointPicture, {
      turns,
      screen: {
        room: async () => {},
        secrets: async () => [],
        still: async () => {
          // A boxed URL lets the test observe retention without keeping the picture.
          const source = new String(
            document.createElement("canvas").toDataURL(),
          );
          window.first ??= new WeakRef(source);
          return source;
        },
      },
      async ask(id, text, attachments) {
        turns.push({ id, text: "Answer", status: "done", steps: [] });
        files.push(attachments);
        return true;
      },
    });
  });
  const point = () => page.locator(".point-stage").press("ArrowRight");
  const ask = async (text) => {
    await page.locator("textarea").fill(text);
    await page.getByLabel("Ask Sample").click();
    await page.locator(".point-asked").filter({ hasText: text }).waitFor();
  };
  await point();
  await ask("First");
  await ask("Follow up");
  await page.getByText("Point at something else").click();
  await point();
  await ask("Second");
  assert.deepEqual(await page.evaluate(() => files), [
    ["picture"],
    [],
    ["picture"],
  ]);
  assert.equal(await page.locator(".point-asked").count(), 3);
  await page.requestGC();
  assert.ok(await page.evaluate(() => !first.deref()));
});
