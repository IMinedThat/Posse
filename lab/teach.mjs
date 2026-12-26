// Teaching a task in the whole window, with a computer that only exists inside
// the page: showing, explaining, pausing, privacy, cancelling, losing it, no
// computer at all, review, saving, failed saves and going through it. No port, screen capture, VM, account or visible window.
//   npm run build && node --import tsx lab/teach.mjs
// ONLY=show,setup runs some parts. TEACH_SHOTS=<folder> also takes pictures.
// On a Mac the webview of the app tries it as well, never on screen.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { chromium } from "playwright";
import { bot, controllerSource, openPage, workspace } from "./mac-page.mjs";

const shots = process.env.TEACH_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// Runs in the page, in front of the mock controller.
function before() {
  const fallback = window.fetch;
  // Browsers keep this one for real addresses, such as Posse's own.
  crypto.randomUUID ??= () =>
    "10000000-1000-4000-8000-" +
    String(Math.random()).slice(2, 14).padEnd(12, "0");
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 680;
  const c = canvas.getContext("2d");
  c.fillStyle = "#e9edf2";
  c.fillRect(0, 0, 1024, 680);
  c.fillStyle = "#2c6bd8";
  c.fillRect(60, 60, 160, 50);
  c.fillStyle = "white";
  c.font = "24px sans-serif";
  c.fillText("Export", 100, 93);
  const picture = canvas.toDataURL("image/jpeg").split(",")[1];
  const pc = (window.pc = {
    local: true,
    mode: "view",
    generation: 1,
    ops: [],
    // What the computer says about the next clicks and keys.
    says: [],
    // Keeps inputs waiting until the check lets them go.
    hold: undefined,
    skills: [],
  });
  window.fetch = async (path, init) => {
    const url = new URL(String(path), location.href);
    if (!["/computer", "/skills"].includes(url.pathname))
      return fallback(path, init);
    const d = JSON.parse(init.body);
    const json = (value, status = 200) =>
      new Response(JSON.stringify(value), { status });
    if (url.pathname === "/skills") {
      if (pc.deaf) throw TypeError("Load failed");
      if (d.op === "save") {
        const old = pc.skills.find((s) => s.id === d.id);
        if ((old?.version ?? 0) !== d.version)
          return json({ error: "Changed." }, 409);
        pc.skills.unshift({ ...d, origin: "Personal", version: d.version + 1 });
        // It arrived, and the answer didn't.
        if (pc.mute) {
          pc.mute = false;
          throw TypeError("Load failed");
        }
        return json({ version: d.version + 1 }, 201);
      }
      return json({ skills: pc.skills });
    }
    // Only what does something. Looking is always fine.
    if (!["frame", "preview", "targets"].includes(d.op)) pc.ops.push(d);
    if (d.op === "targets") {
      if (pc.gone) throw TypeError("Load failed");
      return json({ local: pc.local, remote: !!pc.remote });
    }
    if (d.remote ? !pc.remote : !pc.local)
      return json({ error: "Not configured." }, 503);
    if (pc.lost) return json({ error: "The desktop disconnected." }, 503);
    if (d.op === "frame") pc.looks = (pc.looks ?? 0) + 1;
    if (d.op === "input" && pc.hold) await pc.hold;
    if (d.op === "input" && pc.stuck) {
      pc.stuck = false;
      return json(
        { error: "The desktop could not complete that action." },
        422,
      );
    }
    if (d.op === "resume" && pc.silent) return new Promise(() => {});
    const manual = pc.mode === "manual" && d.token === "lease";
    let value = d.op === "frame" ? picture : true;
    if (d.op === "take") {
      pc.mode = "manual";
      pc.generation++;
      value = "lease";
    }
    if (["resume", "leave"].includes(d.op)) {
      if (!manual) return json({ error: "Changed." }, 409);
      pc.mode = d.op === "resume" ? "view" : "paused";
      pc.generation++;
    }
    if (d.op === "open" && pc.mode !== "view")
      return json({ error: "Changed." }, 409);
    if (d.op === "input" && d.teaching)
      value =
        d.kind === "text"
          ? (pc.says.shift() ?? "typed")
          : (pc.says.shift() ?? "position");
    if (d.op === "checkStep") value = pc.says.shift() ?? "position";
    return json({ mode: pc.mode, generation: String(pc.generation), value });
  };
}
const browser = await chromium.launch();
const open = async (options = {}) => {
  const page = await openPage(
    browser,
    workspace([
      bot("main", "Chief", {
        private_display: options.own === false ? null : "main",
      }),
    ]),
    { still: true, ...options, before },
  );
  await page.locator(".composer").waitFor();
  const button = (name) => page.getByRole("button", { name, exact: true });
  const teach = async () => {
    await button("Add").click();
    await button("Teach a task").click();
  };
  const screen = page.getByAltText("Live Linux desktop");
  return {
    page,
    button,
    teach,
    screen,
    ops: (kind) =>
      page.evaluate(
        (kind) => window.pc.ops.filter((o) => !kind || o.op === kind),
        kind,
      ),
    says: (...answers) =>
      page.evaluate((a) => void window.pc.says.push(...a), answers),
    steps: () =>
      page
        .getByLabel("Recorded steps")
        .locator("li > :is(span:not(.teach-tools), .teach-rename)")
        .allTextContents(),
    // What would be saved, whichever way it is shown.
    text: async () => {
      await button("Edit as text").click();
      const text = await page.getByLabel("Steps", { exact: true }).inputValue();
      await button("Edit as a list").click();
      return text;
    },
    write: async (text) => {
      await button("Edit as text").click();
      await page.getByLabel("Steps", { exact: true }).fill(text);
      await button("Edit as a list").click();
    },
    record: async () => {
      await button("Start recording").click();
      await page.locator('.teach[data-state="recording"]').waitFor();
    },
    // Every input has been asked, answered and drawn.
    settle: async (n) => {
      await page.waitForFunction(
        (n) => window.pc.ops.filter((o) => o.op === "input").length === n,
        n,
      );
      await page.waitForTimeout(300);
    },
    picture: (name) =>
      shots && page.screenshot({ path: `${shots}/${name}.png` }),
    finished: async () => {
      assert.deepEqual(page.problems, []);
      assert.deepEqual(
        await page.evaluate(() =>
          window.mock.unknown.filter((u) => /computer|skills/.test(u)),
        ),
        [],
      );
      await page.context().close();
    },
  };
};
const at = (x, y) => ({ position: { x, y } });
const state = (page) => page.locator(".teach").getAttribute("data-state");

const parts = {
  // From one press to a saved task and going through it.
  async show() {
    const t = await open();
    const { page, button, screen } = t;
    await t.teach();
    await page.getByRole("dialog", { name: "Show the task" }).waitFor();
    await screen.waitFor();
    assert.equal(await state(page), "ready");
    await page.getByText("Not recording yet").waitFor();
    // Looking is all that happened, and the first question is ready for words.
    assert.deepEqual(await t.ops(), []);
    await t.picture("1-ready");
    await page.keyboard.type("Weekly report");
    assert.equal(
      await page.getByLabel("What will you show?").inputValue(),
      "Weekly report",
    );
    // Enter only goes on to the button. Recording takes a press of its own.
    await page.keyboard.press("Enter");
    assert.equal(await state(page), "ready");
    assert.equal(
      await page.evaluate(() => document.activeElement.textContent),
      "Start recording",
    );
    await page.getByLabel("Start with").selectOption("chromium");
    await t.record();
    assert.deepEqual(
      (await t.ops()).map((o) => o.op),
      ["open", "take"],
    );

    await t.says("Export", "position", "typed");
    await screen.click(at(80, 60));
    await screen.click(at(300, 200));
    await page.keyboard.type("quarterly hunter2");
    await t.settle(19);
    await button("Tab").click();
    await button("Esc").click();
    await t.settle(21);
    assert.deepEqual(await t.steps(), [
      "Open the browser",
      "Click Export",
      "Click without a name",
      "Type Text",
      "Press Tab",
      "Press Escape",
    ]);
    // Only the first letter needed a look, and no step has the words.
    const texts = (await t.ops("input")).filter((o) => o.kind === "text");
    assert.equal(texts.filter((o) => o.teaching).length, 1);
    await page.getByLabel("What did you click? Step 3").fill("the date box");
    await page.keyboard.press("Enter");
    // Then the keys go to the screen again.
    const onScreen = () =>
      page.waitForFunction(
        () => document.activeElement.alt === "Live Linux desktop",
      );
    await onScreen();
    await page.getByLabel(/^What goes here.* Step 4$/).fill("Report name");
    await page.keyboard.press("Enter");
    // A named step is one line, and its name can be changed.
    assert.equal(
      await page.getByLabel("Recorded steps").locator("input").count(),
      0,
    );
    await button("Click the date box").click();
    await page.keyboard.type(" on top");
    await page.keyboard.press("Enter");
    // Notes go below the step they are about, also an earlier one.
    await page.getByLabel("Explain this step").fill("Only last week’s numbers");
    await page.keyboard.press("Enter");
    await onScreen();
    await button("Add a note to step 2").click();
    await page.getByLabel("Explain this step").fill("The blue one");
    await button("Add note").click();
    await page.getByLabel("Explain this step").fill("password: hunter2");
    await button("Add note").click();
    await page.getByText("Leave passwords and keys out.").waitFor();
    await page.getByLabel("Explain this step").fill("");
    assert.deepEqual(await t.steps(), [
      "Open the browser",
      "Click Export",
      "The blue one",
      "Click the date box on top",
      "Type Report name",
      "Press Tab",
      "Press Escape",
      "Only last week’s numbers",
    ]);
    await t.picture("2-recording");
    // A step takes its notes along, and brings them back.
    await button("Remove step 2").click();
    assert.equal((await t.steps()).length, 6);
    await button("Undo").click();
    assert.deepEqual((await t.steps()).slice(1, 3), [
      "Click Export",
      "The blue one",
    ]);

    // A pause goes on using the computer and writes nothing down.
    await button("Pause").click();
    assert.equal(await state(page), "paused");
    await screen.click(at(50, 50));
    await page.keyboard.type("pw");
    await t.settle(24);
    assert.ok((await t.ops("input")).slice(-3).every((o) => !o.teaching));
    assert.equal((await t.steps()).length, 8);
    await button("Resume").click();
    assert.equal(await state(page), "recording");
    // The computer stops by itself where something may be private. What
    // happened there can be told instead, and only if they want to.
    await t.says("pause");
    await screen.click(at(90, 90));
    await page.keyboard.type("x");
    await t.settle(26);
    await page.getByText(/Paused by itself/).waitFor();
    assert.equal((await t.steps()).length, 8);
    await t.picture("3-paused");
    await page.getByLabel("Explain this step").fill("Ask me to sign in");
    await page.keyboard.press("Enter");
    assert.equal((await t.steps()).at(-1), "Ask me to sign in");
    // Their own words can be corrected where they stand. Escape takes that
    // back, and a password is refused.
    const words = page.getByLabel("Words of step 7");
    await button("Ask me to sign in").click();
    await words.fill("Something else");
    await page.keyboard.press("Escape");
    assert.equal((await t.steps()).at(-1), "Ask me to sign in");
    assert.equal(await state(page), "paused");
    await button("Ask me to sign in").click();
    await words.fill("password: hunter2");
    await page.keyboard.press("Enter");
    await page.getByText("Leave passwords and keys out.").waitFor();
    await words.fill("Ask me to sign in first");
    await page.keyboard.press("Enter");
    assert.equal((await t.steps()).at(-1), "Ask me to sign in first");
    await button("The blue one").click();
    await page.getByLabel("Words of this note").fill("The blue one on top");
    await page.keyboard.press("Enter");
    // What was recorded stays as it happened.
    assert.equal(await button("Click Export").count(), 0);

    await button("Remove step 5").click();
    await button("Finish").click();
    await page.getByRole("dialog", { name: "Teach a task" }).waitFor();
    assert.equal((await t.ops()).at(-1).op, "resume");
    assert.equal(await page.evaluate(() => window.pc.mode), "view");
    assert.equal(
      await t.text(),
      [
        "Open the browser",
        "Click Export",
        "Note: The blue one on top",
        "Click the date box on top",
        "Type {{report_name}}",
        "Press Escape",
        "Note: Only last week’s numbers",
        "Ask me to sign in first",
      ].join("\n"),
    );
    await t.picture("4-review");
    assert.equal(await page.evaluate(() => window.pc.skills.length), 0);
    // What is still in the last box is saved too.
    await page.getByLabel("Add a step").fill("Check the total");
    assert.equal(
      await page.getByLabel("Task name").inputValue(),
      "Weekly report",
    );
    await button("Save task").click();
    await page.getByRole("dialog", { name: "Task saved" }).waitFor();
    const saved = await page.evaluate(() => window.pc.skills);
    assert.equal(saved.length, 1);
    assert.match(saved[0].steps, /Ask me to sign in first\nCheck the total$/);
    assert.doesNotMatch(JSON.stringify(saved), /hunter2|quarterly/);
    await t.picture("5-saved");

    // Going through it needs no values, no control and never sends anything.
    const calls = (await t.ops()).length;
    await page.getByLabel("Report name").fill("Sample");
    await button("Walk through it").click();
    await page.getByRole("dialog", { name: "Try the task" }).waitFor();
    await page.getByText("Step 1 of 7").waitFor();
    await page.getByText("Open the browser", { exact: true }).waitFor();
    await button("Looks right").click();
    await page.getByText("Note: The blue one on top").waitFor();
    await page.getByText(/can change or send something/).waitFor();
    assert.equal((await t.ops()).length, calls);
    // A closer look takes the computer, and a wrong answer is no dead end.
    await button("Check its name on the screen").click();
    await page.getByText("Click it on the screen.", { exact: false }).waitFor();
    const preview = page.getByAltText("Task test preview");
    await t.says("Save", "position", "Export");
    await preview.click(at(60, 60));
    await page.getByText("That one is called Save.").waitFor();
    await preview.click(at(60, 60));
    await page.getByText(/can’t name what’s there/).waitFor();
    await preview.click(at(60, 60));
    await page.getByText("That’s it: Export.").waitFor();
    await t.picture("6-try");
    await button("Looks right").click();
    await button("Needs work").click();
    await page.getByText("Type Sample", { exact: true }).waitFor();
    await button("Back").click();
    await page.getByText("Step 3 of 7").waitFor();
    await page.getByText("You marked this one.").waitFor();
    await button("Needs work").click();
    // Ending early keeps what was marked, and claims nothing about the rest.
    await button("End test").click();
    await page
      .getByText("1 step needs work. 4 steps weren’t checked.")
      .waitFor();
    assert.equal(
      await page.evaluate(() => document.activeElement.tagName),
      "H3",
    );
    await button("Go on").click();
    await page.getByText("Step 4 of 7").waitFor();
    // A computer that doesn't answer never holds up a step.
    for (let i = 0; i < 4; i++) await button("Looks right").click();
    await page.getByText("1 step needs work.").waitFor();
    await t.picture("6-try-over");
    await button("Correct steps").click();
    await page.waitForFunction(() => window.pc.mode === "view");
    assert.deepEqual(
      [...new Set((await t.ops()).slice(calls).map((o) => o.op))],
      ["take", "checkStep", "resume"],
    );
    // The review shows which one, until it is changed.
    assert.equal(await page.locator(".teach-path").count(), 0);
    const marked = page.locator("[data-flagged] textarea");
    assert.equal(await marked.inputValue(), "Click the date box on top");
    await marked.fill("Click the date box in the toolbar");
    assert.equal(await marked.count(), 0);
    await button("Save task").click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    assert.deepEqual(
      await page.evaluate(() => window.pc.skills.map((s) => s.version)),
      [2, 1],
    );
    assert.equal(
      await page.evaluate(
        () => window.mock.calls.filter((c) => c.path === "/send").length,
      ),
      0,
    );
    await t.finished();
  },
  // What was done before Pause counts, what came after never does, however
  // slowly the computer answers.
  async late() {
    const t = await open();
    const { page, button, screen } = t;
    await t.teach();
    await t.record();
    const hold = () =>
      page.evaluate(() => {
        window.pc.hold = new Promise((go) => (window.release = go));
      });
    const release = () =>
      page.evaluate(() => {
        window.pc.hold = undefined;
        window.release();
      });
    await hold();
    await t.says("Export");
    await screen.click(at(80, 60));
    await button("Pause").click();
    await screen.click(at(200, 200));
    await page.keyboard.type("pw");
    await button("Resume").click();
    await release();
    await t.settle(4);
    assert.deepEqual(
      (await t.ops("input")).map((o) => !!o.teaching),
      [true, false, false, false],
    );
    assert.deepEqual(await t.steps(), ["Click Export"]);
    // A private screen also drops what was already on its way.
    await hold();
    await t.says("pause", "Save");
    await screen.click(at(80, 60));
    await screen.click(at(190, 160));
    await release();
    await t.settle(6);
    await page.getByText(/Paused by itself/).waitFor();
    assert.deepEqual(await t.steps(), ["Click Export"]);
    // Two quick clicks are one, and the page's own word never goes out.
    await page.evaluate(() => (window.pc.says = []));
    await button("Resume").click();
    await t.says("Open");
    await screen.dblclick(at(120, 90));
    await t.settle(8);
    assert.deepEqual(await t.steps(), ["Click Export", "Double-click Open"]);
    assert.ok((await t.ops("input")).every((o) => !("double" in o)));
    // One that was refused leaves no step, and says so.
    await page.evaluate(() => (window.pc.stuck = true));
    await screen.click(at(300, 90));
    await page.getByText(/do it again/).waitFor();
    assert.equal((await t.steps()).length, 2);
    // A long swipe is a few turns, not one for each of its events.
    const before = (await t.ops("input")).length;
    await screen.hover({ position: { x: 200, y: 200 } });
    await hold();
    for (let i = 0; i < 60; i++) await page.mouse.wheel(0, 12);
    await release();
    await page.waitForTimeout(600);
    const turns = (await t.ops("input")).slice(before);
    assert.ok(turns.length > 1 && turns.length < 8, `${turns.length} turns`);
    assert.ok(turns.every((o) => o.button === 5 && !o.teaching));
    assert.equal((await t.steps()).at(-1), "Scroll down");
    await t.finished();
  },
  // Leaving in every way there is.
  async leaving() {
    const t = await open();
    const { page, button, screen } = t;
    const gone = () => page.locator(".teach").waitFor({ state: "detached" });
    // Before anything was recorded, closing leaves no form behind.
    await t.teach();
    await screen.waitFor();
    await page.keyboard.press("Escape");
    await gone();
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.deepEqual(await t.ops(), []);
    // Cancel asks once there is something to lose.
    await t.teach();
    await t.record();
    await screen.click(at(80, 60));
    await page.getByLabel("Recorded steps").waitFor();
    await button("Cancel").click();
    await button("Keep going").click();
    assert.equal((await t.steps()).length, 1);
    // Escape answers that question and keeps the lesson.
    await button("Cancel").click();
    await page.keyboard.press("Escape");
    await button("Throw away").waitFor({ state: "detached" });
    assert.equal((await t.steps()).length, 1);
    await button("Cancel").click();
    await button("Throw away").click();
    await gone();
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.equal(await page.evaluate(() => window.pc.mode), "view");
    // Nothing of it comes back.
    await t.teach();
    await t.record();
    assert.equal(await page.getByLabel("Recorded steps").count(), 0);
    await t.says("Save");
    await screen.click(at(80, 60));
    await page.getByLabel("Recorded steps").waitFor();
    // Escape leaves the screen first. The next one ends the lesson and keeps it.
    await page.keyboard.press("Escape");
    assert.equal(
      await page.evaluate(() => document.activeElement.textContent),
      "Pause",
    );
    await page.keyboard.press("Escape");
    await page.getByRole("dialog", { name: "Teach a task" }).waitFor();
    await page.waitForFunction(() => window.pc.mode === "view");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await t.teach();
    await page
      .getByText("This task isn’t saved yet.", { exact: false })
      .waitFor();
    assert.equal(await t.text(), "Click Save");
    // More steps go below the ones that are there.
    await button("Show more on the computer").click();
    await page.getByRole("heading", { name: "Show Chief more" }).waitFor();
    await t.record();
    await screen.click(at(10, 60));
    await page.getByLabel("Recorded steps").waitFor();
    await button("Finish").click();
    assert.match(
      await t.text(),
      /^Click Save\nClick at \d+, \d+ — describe the target$/,
    );
    // An unnamed click asks for its name where it stands.
    await page.getByText(/One click has no name yet/).waitFor();
    await page.getByLabel("What did you click? Step 2").fill("the list");
    assert.equal(await t.text(), "Click Save\nClick the list");
    await button("Show more on the computer").click();
    await t.record();
    await screen.click(at(10, 60));
    await page.getByLabel("Recorded steps").waitFor();
    await button("Finish").click();
    await button("Have Chief ask me instead").click();
    assert.match(await t.text(), /\nStop and ask me what to click here$/);
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    // Something new starts with the computer, and the old one is still there.
    await page.locator(".composer textarea").fill("Watch me sort a list");
    await page.keyboard.press("Enter");
    assert.equal(
      await page.getByLabel("What will you show?").inputValue(),
      "sort a list",
    );
    await page.keyboard.press("Escape");
    await gone();
    await t.teach();
    assert.match(await t.text(), /^Click Save\n/);
    // Starting over takes two presses, and then it is gone.
    await button("Start over").click();
    await button("Keep it").click();
    await button("Start over").click();
    await button("Throw them away").click();
    await page.getByText("Not recording yet").waitFor();
    await page.keyboard.press("Escape");
    await gone();
    await t.teach();
    await page.getByText("Not recording yet").waitFor();
    // A computer that never answers doesn't keep anybody in a lesson.
    await t.record();
    await t.says("Save");
    await screen.click(at(80, 60));
    await page.getByLabel("Recorded steps").waitFor();
    await page.evaluate(() => (window.pc.silent = true));
    await button("Finish").click();
    await page.getByText("Finishing…").waitFor();
    await page
      .getByRole("dialog", { name: "Teach a task" })
      .waitFor({ timeout: 9000 });
    assert.equal(await t.text(), "Click Save");
    await t.finished();
  },
  // A computer someone paused on purpose stays paused, and one that is off or
  // out of reach says so.
  async states() {
    const t = await open();
    const { page, button, screen } = t;
    const startOver = async () => {
      await button("Start over").click();
      await button("Throw them away").click();
    };
    await page.evaluate(() => (window.pc.mode = "paused"));
    await t.teach();
    await screen.waitFor();
    assert.equal(await page.getByLabel("Start with").count(), 0);
    await t.record();
    await screen.click(at(80, 60));
    await page.getByLabel("Recorded steps").waitFor();
    await button("Finish").click();
    await page.getByRole("dialog", { name: "Teach a task" }).waitFor();
    assert.equal(await page.evaluate(() => window.pc.mode), "paused");
    await page.keyboard.press("Escape");
    await page.evaluate(() => (window.pc.mode = "view"));
    // A hidden window or a lost connection pauses, and keeps every step.
    await t.teach();
    await startOver();
    await t.record();
    await screen.click(at(80, 60));
    await page.getByLabel("Recorded steps").waitFor();
    const hide = (hidden) =>
      page.evaluate((hidden) => {
        Object.defineProperty(document, "hidden", {
          configurable: true,
          value: hidden,
        });
        document.dispatchEvent(new Event("visibilitychange"));
      }, hidden);
    await hide(true);
    await page.waitForFunction(() => window.pc.mode === "paused");
    await hide(false);
    await page
      .getByText("Paused while this window was out of sight.")
      .waitFor();
    await screen.waitFor();
    await button("Resume").click();
    await page.locator('.teach[data-state="recording"]').waitFor();
    // A short loss mends itself, and recording still waits for a press.
    const lose = (lost) =>
      page.evaluate((lost) => {
        window.pc.lost = lost;
        if (!lost) window.pc.mode = "paused";
      }, lost);
    await lose(true);
    await page.getByText(/Trying again/).waitFor();
    assert.equal(await state(page), "paused");
    assert.equal(await button("Resume").count(), 0);
    await t.picture("9-lost");
    await lose(false);
    await screen.waitFor();
    assert.equal(await state(page), "paused");
    assert.equal((await t.steps()).length, 1);
    await page.getByText(/The computer is back/).waitFor();
    await button("Resume").click();
    await page.locator('.teach[data-state="recording"]').waitFor();
    // So does a press, for whoever doesn't want to wait.
    await lose(true);
    await button("Reconnect").waitFor();
    await lose(false);
    await button("Reconnect").click();
    await screen.waitFor();
    await button("Resume").click();
    await page.locator('.teach[data-state="recording"]').waitFor();
    // Once it stopped trying, coming back to the window looks again, and the
    // picture goes on moving instead of standing still.
    await lose(true);
    await page
      .getByText("The computer didn’t answer.")
      .waitFor({ timeout: 25000 });
    await page.getByText(/^Your step is still here/).waitFor();
    await lose(false);
    await hide(true);
    await hide(false);
    await screen.waitFor();
    const looks = () => page.evaluate(() => window.pc.looks);
    const seen = await looks();
    await page.waitForTimeout(1200);
    assert.ok((await looks()) > seen + 2, "the picture stands still");
    assert.equal(await state(page), "paused");
    await button("Resume").click();
    await page.locator('.teach[data-state="recording"]').waitFor();
    // Finishing works without the computer too.
    await lose(true);
    await button("Reconnect").waitFor();
    await button("Finish").click();
    await page.getByRole("dialog", { name: "Teach a task" }).waitFor();
    assert.match(await t.text(), /^Click at/);
    await lose(false);
    await page.keyboard.press("Escape");
    await page.evaluate(() => (window.pc.mode = "busy"));
    await t.teach();
    await startOver();
    await page
      .getByText("Another window has control of this computer.", {
        exact: false,
      })
      .waitFor();
    assert.ok(await button("Start recording").isDisabled());
    await page.evaluate(() => (window.pc.mode = "off"));
    await button("Start desktop").waitFor();
    await page.getByText("The computer is off.").waitFor();
    await t.finished();
  },
  // Without a computer the task can be told, saved and gone through all the
  // same, and there is a way to get one.
  async setup() {
    for (const [options, words] of [
      [{}, "Chief doesn’t have a computer yet"],
      [{ own: false }, "Chief has no computer"],
    ]) {
      const t = await open(options);
      const { page, button } = t;
      const heading = page.getByRole("heading", { name: words });
      await page.evaluate(() => (window.pc.local = false));
      await t.teach();
      await heading.waitFor();
      assert.deepEqual(await t.ops(), []);
      await t.picture("7-setup" + (options.own === false ? "-none" : ""));
      if (options.own !== false) {
        await page.getByText("Set up a computer for Chief").click();
        await page.getByText("npm run computers").waitFor();
        await t.picture("7-setup-open");
        await button("Check again").click();
        await heading.waitFor();
        // Nobody answering is not the same as no computer.
        await page.evaluate(() => (window.pc.gone = true));
        await page.getByText("Set up a computer for Chief").click();
        await button("Check again").click();
        await page.getByRole("heading", { name: /can’t reach/ }).waitFor();
        await page.evaluate(() => {
          window.pc.gone = false;
          window.pc.local = true;
        });
        await button("Check again").click();
        await t.screen.waitFor();
        await page.evaluate(() => (window.pc.local = false));
        await button("Write the steps instead").click();
      } else await button("Describe the steps").click();
      await page.getByRole("dialog", { name: "Teach a task" }).waitFor();
      // Nothing to save yet, and the first box is ready for words.
      assert.equal(
        await page.evaluate(
          () => document.activeElement.closest("label")?.innerText,
        ),
        "Task name",
      );
      await page.getByLabel("Task name").fill("Weekly list");
      await button("Save task").click();
      await page.getByText("Add at least one step before saving.").waitFor();
      const next = page.getByLabel("Add a step");
      await next.fill("Open the list for {{week}}");
      await page.keyboard.press("Enter");
      await page.keyboard.type("Count the rows");
      await page.keyboard.press("Enter");
      await page
        .getByText("Asks for Week each time.", { exact: false })
        .waitFor();
      // Enter in a line makes room below it, and an emptied line goes.
      await page.getByLabel("Step 1", { exact: true }).focus();
      await page.keyboard.press("Enter");
      await page.keyboard.type("Sort it by name");
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
      const text =
        "Open the list for {{week}}\nSort it by name\nCount the rows";
      assert.equal(await t.text(), text);
      await button("Move step 3 up").click();
      assert.equal(
        await page.evaluate(() =>
          document.activeElement.getAttribute("aria-label"),
        ),
        "Move step 2 up",
      );
      await button("Move step 2 down").click();
      assert.equal(await t.text(), text);
      await page.getByLabel("Step 2", { exact: true }).fill("");
      assert.equal(await page.getByLabel("Step 3", { exact: true }).count(), 1);
      await next.focus();
      assert.equal(await page.getByLabel("Step 3", { exact: true }).count(), 0);
      await button("Undo").click();
      assert.equal(await t.text(), text);
      await page
        .getByLabel("Step 3", { exact: true })
        .fill("password: hunter2");
      await page
        .getByText("This looks like a password or a key.", { exact: false })
        .waitFor();
      await button("Save task").click();
      await page
        .getByText("Take passwords and keys out before saving.")
        .waitFor();
      await page.getByLabel("Step 3", { exact: true }).fill("Count the rows");
      await t.picture("7-describe");
      // An answer that got lost is no reason to save it twice.
      await page.evaluate(() => (window.pc.deaf = true));
      await button("Save task").click();
      await page.getByText(/Posse didn’t answer/).waitFor();
      await page.evaluate(() => {
        window.pc.deaf = false;
        window.pc.mute = true;
      });
      await button("Save task").click();
      await page.getByRole("dialog", { name: "Task saved" }).waitFor();
      assert.deepEqual(
        await page.evaluate(() =>
          window.pc.skills.map((s) => [s.name, s.version, s.steps]),
        ),
        [["Weekly list", 1, text]],
      );
      await button("Walk through it").click();
      await page.getByText("Step 1 of 3").waitFor();
      assert.equal(await page.locator(".teach-now mark").textContent(), "Week");
      await t.picture("7-try" + (options.own === false ? "-none" : ""));
      assert.equal(await page.locator(".teach img").count(), 0);
      for (let i = 0; i < 3; i++) await button("Looks right").click();
      await page.getByText(/All 3 steps look right/).waitFor();
      await button("Use in chat").click();
      await page.getByLabel("Week", { exact: true }).fill("this week");
      await button("Preview in chat").click();
      await page.getByRole("dialog").waitFor({ state: "detached" });
      assert.match(
        await page.locator(".composer textarea").inputValue(),
        /Open the list for this week\nSort it by name/,
      );
      assert.deepEqual(await t.ops(), []);
      await t.finished();
    }
  },
  // A computer somewhere else is as good, when it is the only one.
  async remote() {
    const t = await open();
    const { page, button, screen } = t;
    await page.evaluate(() => {
      window.pc.local = false;
      window.pc.remote = true;
    });
    await t.teach();
    await screen.waitFor();
    await t.record();
    await t.says("Save");
    await screen.click(at(80, 60));
    await page.getByLabel("Recorded steps").waitFor();
    await button("Finish").click();
    assert.equal(await t.text(), "Click Save");
    assert.ok((await t.ops()).every((o) => o.remote === true));
    await t.finished();
  },
  // Asking in the chat starts the same way, and saved tasks open for review.
  async asking() {
    const t = await open();
    const { page, button } = t;
    const say = async (words) => {
      await page.locator(".composer textarea").fill(words);
      await page.keyboard.press("Enter");
    };
    const over = () => page.getByRole("dialog").waitFor({ state: "detached" });
    for (const words of [
      "Watch me export a report",
      "Teach you to export a report",
    ]) {
      await say(words);
      await t.screen.waitFor();
      await button("Write the steps instead").click();
      assert.equal(
        await page.getByLabel("Task name").inputValue(),
        "export a report",
      );
      await page.keyboard.press("Escape");
      await over();
      assert.equal(await page.locator(".composer textarea").inputValue(), "");
    }
    await say("Teach a task: Open the list and review it");
    assert.equal(await t.text(), "Open the list and review it");
    // Importing is there for whoever looks for it.
    assert.ok(!(await page.getByLabel("Import instructions").isVisible()));
    await page.getByText("More options", { exact: true }).click();
    await page.getByLabel("Import instructions").setInputFiles({
      name: "SKILL.md",
      mimeType: "text/markdown",
      buffer: Buffer.from("# List\n\nOpen the list and review it"),
    });
    await page.waitForFunction(
      () =>
        document.querySelector('[role="dialog"] input[required]').value ===
        "List",
    );
    // A line nobody filled in is not saved.
    await button("Add a check").click();
    await button("Save task").click();
    await page.getByRole("dialog", { name: "Task saved" }).waitFor();
    await button("Done").click();
    await over();
    // An older task keeps its history, and no lesson starts by itself.
    const edit = async () => {
      if (
        !(await page
          .locator(".skill")
          .getAttribute("open")
          .catch(() => null)) &&
        !(await page.locator(".skill").evaluate((d) => d.open))
      )
        await page.locator(".skill > summary").click();
      await page
        .locator(".skill")
        .getByRole("button", { name: "Edit" })
        .click();
    };
    await edit();
    await t.write("Open the list twice");
    // Changes to it are kept when the window closes, and can be undone.
    await page.keyboard.press("Escape");
    await over();
    await edit();
    await page.getByText(/changed this task before/).waitFor();
    assert.equal(await t.text(), "Open the list twice");
    await button("Go back to the saved one").click();
    await button("Throw them away").click();
    assert.equal(await t.text(), "Open the list and review it");
    await t.write("Open the list twice");
    await button("Save task").click();
    await over();
    const versions = () =>
      page.evaluate(() => window.pc.skills.map((s) => [s.version, s.steps]));
    assert.deepEqual(await versions(), [
      [2, "Open the list twice"],
      [1, "Open the list and review it"],
    ]);
    // Somebody else saved it meanwhile. Neither version is lost.
    await edit();
    await t.write("Mine");
    await page.evaluate(() => {
      const [last] = window.pc.skills;
      window.pc.skills.unshift({ ...last, version: 3, steps: "Theirs" });
    });
    await button("Save task").click();
    await page.getByText(/changed this task somewhere else/).waitFor();
    await button("Keep mine as a new task").click();
    await button("Save task").click();
    await page.getByRole("dialog", { name: "Task saved" }).waitFor();
    assert.deepEqual((await versions()).slice(0, 2), [
      [1, "Mine"],
      [3, "Theirs"],
    ]);
    assert.ok((await t.ops()).every((o) => !["take", "input"].includes(o.op)));
    await t.finished();
  },
  // Everything has room on a phone and in the light look.
  async small() {
    for (const [width, height, dark] of [
      [390, 844, false],
      [900, 640, true],
      [1220, 800, false],
    ]) {
      const t = await open({ width, height, dark });
      const { page, button, screen } = t;
      await t.teach();
      await screen.waitFor();
      const fits = async (name) => {
        const [inside, outside] = await page
          .getByRole("dialog")
          .evaluate((el) => [el.scrollWidth, el.clientWidth]);
        assert.ok(
          inside <= outside + 1,
          `${name} ${width}: ${inside} > ${outside}`,
        );
        await t.picture(`8-${width}-${name}`);
      };
      await fits("ready");
      await t.record();
      // The controls stay where they are, however long the list gets.
      const place = async () => (await button("Finish").boundingBox()).y;
      const before = await place();
      for (let i = 0; i < 12; i++) await screen.click(at(20 + i * 20, 60));
      await t.settle(12);
      await fits("recording");
      // Recording never scrolls the screen away.
      const picture = await screen.boundingBox();
      assert.ok(picture.y > 0 && picture.y + picture.height < height);
      if (width > 860) {
        assert.ok(Math.abs((await place()) - before) <= 60);
        const { y, height: tall } = await button("Finish").boundingBox();
        assert.ok(y > 0 && y + tall < height, "Finish is in view");
      }
      await button("Finish").click();
      await page.getByLabel("Steps of this task").waitFor();
      await fits("review");
      // So does Save, below a long list.
      const save = await button("Save task").boundingBox();
      assert.ok(save.y + save.height < height, "Save is in view");
      await page.getByLabel("Task name").fill("A long one");
      await button("Save task").click();
      await button("Walk through it").click();
      await page.getByText("Step 1 of 12").waitFor();
      await page.getByAltText("Task test preview").waitFor();
      await fits("try");
      await t.finished();
    }
  },
};
// The same built window in the Mac's own webview, 760 px wide and never on
// screen, with real clicks and keys. Built the way sidebar.mjs does it.
async function webview() {
  const dir = mkdtempSync(tmpdir() + "/teach-");
  let child;
  try {
    cpSync("dist", dir, { recursive: true });
    const html = readFileSync(dir + "/index.html", "utf8");
    const script = html.match(/<script[^>]+src="([^"]+)"[^>]*><\/script>/);
    const code = readFileSync(dir + script[1], "utf8");
    writeFileSync(
      dir + "/setup.js",
      `(${controllerSource})(${JSON.stringify({
        state: workspace([bot("main", "Chief", { private_display: "main" })]),
        workspaceKey: "mock",
      })});
      (${before})();
      window.problems = [];
      addEventListener("error", (e) => problems.push(e.message));
      window.wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
      window.$ = (s) => document.querySelector(s);
      window.named = (name) => [...document.querySelectorAll("button, [role=button]")].find((b) => (b.ariaLabel || b.textContent.trim()) === name && b.offsetParent);`,
    );
    writeFileSync(
      dir + "/index.html",
      html
        .replace(
          "<head>",
          () =>
            '<head><meta name="local-controller" content="3"><script src="setup.js"></script>',
        )
        .replace(script[0], "")
        .replace(/(href|src)="\//g, '$1="./')
        .replaceAll(" crossorigin", "")
        .replace(
          "</body>",
          () =>
            '<script type="module">' +
            code.replaceAll("</script", "<\\/script") +
            "</script></body>",
        ),
    );
    execFileSync("swiftc", ["lab/mail-editor.swift", "-o", dir + "/webview"], {
      stdio: ["ignore", "ignore", "inherit"],
    });
    child = spawn(dir + "/webview", [dir + "/index.html"], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    const lines = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    const ask = async (command) => {
      child.stdin.write(JSON.stringify(command) + "\n");
      const { value, error } = JSON.parse((await lines.next()).value);
      if (error) throw Error(error);
      return value;
    };
    const js = (code) => ask({ js: code });
    const is = async (code, message) => {
      for (let i = 0; i < 160; i++) {
        if (await js(`return !!(${code})`).catch(() => false)) return;
        await new Promise((ok) => setTimeout(ok, 50));
      }
      throw Error(message ?? code);
    };
    // A place in it, from its left top corner, or its middle.
    const click = async (find, dx, dy) => {
      await is(find);
      const { x, y } = await js(
        `const e = ${find}; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return { x: r.x + (${dx ?? "r.width / 2"}), y: r.y + (${dy ?? "r.height / 2"}) }`,
      );
      for (const mouse of ["down", "up"]) await ask({ mouse, x, y });
      await js("await wait(80)");
    };
    const press = (name) => click(`named(${JSON.stringify(name)})`);
    const type = async (text) => {
      for (const letter of text) await ask({ code: 0, text: letter, mods: [] });
      await js("await wait(80)");
    };
    const enter = async () => {
      await ask({ code: 36, text: "\r", mods: [] });
      await js("await wait(80)");
    };
    const picture = (name) =>
      shots && ask({ shot: `${shots}/webkit-${name}.png` });
    const screen = `$('[alt="Live Linux desktop"]')`;
    const fits = async (where) =>
      assert.ok(
        await js(
          "return document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('[role=dialog]')].every((d) => d.scrollWidth <= d.clientWidth + 1)",
        ),
        where + " is too wide",
      );

    await press("Add");
    await press("Teach a task");
    await is(`${screen}?.naturalWidth`, "no screen");
    await is('$(".teach").dataset.state === "ready"');
    // The first question already has the keys.
    await type("Weekly report");
    assert.equal(
      await js("return document.activeElement.value"),
      "Weekly report",
    );
    await fits("ready");
    await picture("ready");
    await press("Start recording");
    await is('$(".teach").dataset.state === "recording"');
    await js('pc.says.push("Export", "position", "typed")');
    await click(screen, 80, 40);
    await click(screen, 200, 120);
    await type("hunter2");
    await is('pc.ops.filter((o) => o.op === "input").length === 9');
    await is("$(\"[aria-label='Recorded steps']\").children.length === 3");
    await click("$(\"[aria-label='What did you click? Step 2']\")");
    await type("the date box");
    await enter();
    assert.equal(
      await js("return document.activeElement.alt"),
      "Live Linux desktop",
    );
    await fits("recording");
    await picture("recording");
    await press("Pause");
    await is('$(".teach").dataset.state === "paused"');
    await press("Resume");
    await press("Finish");
    await is("named('Save task')", "no review");
    // Clicking a line writes in it, and Enter starts the next one.
    await click("$(\"[aria-label='Steps of this task'] textarea\")");
    await js(
      "const e = document.activeElement; e.setSelectionRange(e.value.length, e.value.length)",
    );
    await enter();
    await type("Wait for the list");
    await fits("review");
    await picture("review");
    await press("Save task");
    await is("pc.skills.length === 1", "not saved");
    const saved = await js("return pc.skills[0]");
    assert.equal(saved.title ?? saved.name, "Weekly report");
    const all = JSON.stringify(saved);
    assert.ok(!all.includes("hunter2"));
    assert.match(all, /Click Export\\nWait for the list\\nClick the date box/);
    await press("Walk through it");
    await is("/Step 1 of 4/.test(document.body.textContent)", "no walkthrough");
    await js("await wait(500)");
    await fits("walkthrough");
    assert.ok(
      await js(
        'return named("Looks right").getBoundingClientRect().bottom < $("[role=dialog]").getBoundingClientRect().bottom',
      ),
      "the answer is out of view",
    );
    await picture("walkthrough");
    await press("Looks right");
    await is("/Step 2 of 4/.test(document.body.textContent)");
    assert.equal(await js("return pc.mode"), "view");
    assert.deepEqual(await js("return problems"), []);
  } finally {
    child?.stdin.end();
    child?.kill();
    rmSync(dir, { recursive: true, force: true });
  }
}
if (process.platform === "darwin") parts.webview = webview;
const only = process.env.ONLY?.split(",");
try {
  // Each has pages of its own, so they can run side by side.
  const results = await Promise.allSettled(
    Object.entries(parts)
      .filter(([name]) => !only || only.includes(name))
      .map(async ([name, run]) => {
        try {
          await run();
          console.log(name, "passed");
        } catch (e) {
          console.error(name, "failed\n", e);
          throw e;
        }
      }),
  );
  if (results.some((r) => r.status === "rejected")) process.exitCode = 1;
} finally {
  await browser.close();
}
