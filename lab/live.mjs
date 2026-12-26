import { testIntegrations } from "./integrations.mjs";
import { testComputers, verifyReboot } from "./computers.mjs";
import { testChoice } from "./choice.mjs";
import { testTools } from "./tools.mjs";
import { testFiles } from "./files.mjs";
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { bot, setEngine } from "./engine.mjs";
import { randomUUID } from "node:crypto";
const origin =
  process.env.NATIVE_SMOKE === "1"
    ? "http://127.0.0.1:4328"
    : "http://127.0.0.1:4318";
const testRun = randomUUID();
const path = ".lab/test-" + testRun + "/";
const firstRun = process.argv.includes("--first-run");
const managerTest = process.argv.includes("--manager");
const standIn = managerTest || process.argv.includes("--library");
const passing = process.argv.includes("--handoffs");
const onPlan = passing || process.argv.includes("--plans");
const pretend = process.argv.includes("--computer-use");
const launch = process.argv.includes("--launch");
const assisting = process.argv.includes("--assistant");
const ending = ["outcomes", "endings", "steps"].find((name) =>
  process.argv.includes("--" + name),
);
const mailing = [
  "emails",
  "first-email",
  "email-editing",
  "email-outcomes",
  "email-review",
  "email-rules",
].find((name) => process.argv.includes("--" + name));
const managed =
  launch ||
  assisting ||
  ending ||
  mailing ||
  process.argv.includes("--managed-apps");
// A computer without a model of its own, as nearly everyone's is.
const noLocal = process.argv.includes("--no-local");
const fixture = standIn
  ? await (await import("./manager.mjs")).fixture()
  : onPlan
    ? await (await import("./plans.mjs")).fixture()
    : pretend
      ? await (await import("./computer-use.mjs")).fixture()
      : managed
        ? await (await import("./managed-apps.mjs")).fixture()
        : undefined;
let server, workerPid;
async function start(newInstall = firstRun || noLocal, extra = {}) {
  server = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      ...(standIn || managed
        ? ["--import", new URL("./fixture-route.mjs", import.meta.url).href]
        : []),
      "controller/main.ts",
    ],
    {
      env: {
        ...process.env,
        ...fixture?.env,
        POSSE_RECOVER: process.argv.includes("--personal") ? "1" : "0",
        TEST_WORKSPACE: "1",
        ...(process.argv.includes("--reply-limit") && {
          TEST_REPLY_LIMIT: "1",
        }),
        ...(noLocal && { TEST_NO_LOCAL: "1" }),
        ...extra,
        TEST_FIRST_RUN: newInstall ? "1" : "0",
        TEST_RUN: testRun,
      },
      stdio: ["ignore", "pipe", "inherit", "ipc"],
    },
  );
  workerPid = undefined;
  server.once("message", (m) => {
    workerPid = m.worker;
  });
  await new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(Error("Startup timeout")), 15000);
    server.stdout.on("data", (d) => {
      if (d.toString().includes("Ready.")) {
        clearTimeout(timer);
        ok();
      }
    });
    server.once("exit", () => {
      clearTimeout(timer);
      fail(Error("Controller exited"));
    });
  });
}
async function stop() {
  if (!server || server.exitCode !== null || server.signalCode) return;
  const exit = once(server, "exit");
  server.kill();
  await exit;
}
async function crash() {
  assert.ok(Number.isInteger(workerPid) && workerPid > 1);
  const crashed = once(server, "exit");
  process.kill(workerPid, "SIGKILL");
  assert.equal((await crashed)[0], 1);
}
const leaving = process.argv.includes("--voice-away");
const voice = leaving || process.argv.includes("--voice");
const browser = await chromium.launch();
try {
  await start();
  const demo = process.argv.includes("--walkthrough");
  const tour = process.argv.includes("--tour");
  const size = tour
    ? { width: 1440, height: 900 }
    : { width: 1280, height: 800 };
  const page = await browser.newPage(
    demo || tour ? { viewport: size, recordVideo: { dir: path, size } } : {},
  );
  page.on("pageerror", (e) => console.error(e.message));
  page.setDefaultTimeout(18000);
  const stalled = process.argv.includes("--stream-recovery");
  if (stalled)
    await page.addInitScript(
      (await import("./stream-recovery.mjs")).interruptFirstStream,
    );
  await page.goto(pathToFileURL(path + "open.html").href);
  const click = async (name) => {
    // Settings is in the menu behind the person's own row.
    const account = page.locator('.account-link[aria-haspopup="menu"]');
    if (name === "Settings" && (await account.count())) {
      await account.click();
      await page.getByRole("menuitem", { name, exact: true }).click();
      return;
    }
    await page.getByRole("button", { name, exact: true }).last().click();
  };
  const wait = (text) => page.getByText(text, { exact: true }).last().waitFor();
  const send = async (text) => {
    await page.getByLabel("Message Chief of Staff").fill(text);
    await click("Send");
    await wait(text);
  };
  const request = async (route, body) =>
    fetch(origin + route, {
      method: "POST",
      headers: {
        authorization: "Bearer " + readFileSync(path + "owner", "utf8"),
      },
      body: JSON.stringify({ generation: 0, ...body }),
    });
  await wait(noLocal ? "Connect a model" : "Qwen 2.5");
  assert.equal((await fetch(origin + "/events")).status, 401);
  console.log("Local owner connected");
  // A new workspace needs one engine. These suites also cover an older one,
  // where AI Scout was made on Hermes.
  if (!firstRun && !noLocal)
    assert.equal((await bot(request, "scout")).engine, "codex");
  if (
    ["--choice", "--integrations", "--tools"].some((flag) =>
      process.argv.includes(flag),
    )
  )
    await setEngine(path, "scout", "hermes");
  if (voice)
    await (
      await import("./voice-call.mjs")
    )
      .voiceCall({
        page,
        path,
        request,
        leaving,
      })
      .catch(async (error) => {
        await page.screenshot({ path: ".lab/voice/failed.png" });
        throw error;
      });
  else if (process.argv.includes("--calls"))
    await (await import("./call-work.mjs")).callWork({ request, path });
  else if (noLocal)
    await (
      await import("./no-local.mjs")
    )
      .noLocal({ page, click, request, start, stop })
      .catch(async (error) => {
        await page.screenshot({ path: ".lab/no-local-failed.png" });
        throw error;
      });
  else if (firstRun)
    await (
      await import("./first-run.mjs")
    ).firstRun({ page, click, request, start, stop });
  else if (stalled)
    await (await import("./stream-recovery.mjs")).recoverStream({ page, send });
  else if (process.argv.includes("--endurance"))
    await (
      await import("./endurance.mjs")
    ).endurance({ page, request, origin, start, stop, crash, send });
  else if (process.argv.includes("--reply-limit")) {
    const change = await request("/model", {
      model: "qwen-1.5b",
      provider: "mlx",
      auth: "none",
    });
    assert.equal(change.status, 200);
    await page.reload();
    await wait("Qwen 2.5 1.5B");
    await send(
      "Write a numbered list of the integers 1 through 500 in order. Include every integer on a separate line.",
    );
    const warning = page.getByText(
      "This reply reached the local model’s length limit. Ask me to continue.",
      { exact: true },
    );
    await warning.waitFor({ timeout: 90000 });
    await page.getByRole("button", { name: "Stop", exact: true }).waitFor({
      state: "hidden",
    });
    await page.reload();
    await warning.waitFor();
    assert.equal(await warning.count(), 1);
    assert.ok((await page.locator(".turn p.reply").first().innerText()).trim());
    console.log("Partial local reply and length warning survived reload");
  } else if (demo)
    await (
      await import("./walkthrough.mjs")
    ).walkthrough({ page, click, request, path });
  else if (process.argv.includes("--personal"))
    await (
      await import("./personal.mjs")
    ).personal({
      request,
      path,
      origin,
      page,
      start,
      stop,
      recover: async () => {
        assert.ok(workerPid > 1);
        const ready = new Promise((ok, fail) => {
          const timeout = setTimeout(
            () => fail(Error("No worker restart")),
            15000,
          );
          server.stdout.on("data", (d) => {
            if (d.toString().includes("Ready.")) {
              clearTimeout(timeout);
              ok();
            }
          });
        });
        process.kill(workerPid, "SIGKILL");
        await ready;
      },
    });
  else if (process.argv.includes("--quit"))
    await (
      await import("./quit.mjs")
    ).quit({
      request,
      path,
      start,
      stop,
      server: () => server,
      worker: () => workerPid,
    });
  else if (process.argv.includes("--lifecycle"))
    await (
      await import("./lifecycle.mjs")
    ).lifecycleTest({ page, request, path, start, crash });
  else if (process.argv.includes("--clients"))
    await (
      await import("./clients.mjs")
    ).clients({ page, request, click, origin, stop, start });
  else if (process.argv.includes("--fresh-display"))
    await (
      await import("./fresh-display.mjs")
    ).freshDisplay({ page, request, click, start, stop });
  else if (process.argv.includes("--branches"))
    await (
      await import("./branches.mjs")
    ).branches({ page, request, click, start, stop });
  else if (process.argv.includes("--roster"))
    await (
      await import("./roster.mjs")
    ).rosterTest({ page, request, click, start, stop, path });
  else if (managerTest || process.argv.includes("--learn"))
    await (
      await import("./manager.mjs")
    ).manager({
      page,
      request,
      start,
      stop,
      fixture,
      crash,
      token: fixture?.token ?? randomUUID(),
      live: !managerTest,
    });
  else if (passing)
    await (
      await import("./handoffs.mjs")
    ).handoffs({ page, request, path, origin, fixture, start, stop });
  else if (onPlan)
    await (
      await import("./plans.mjs")
    )
      .plans({ page, click, request, path, fixture })
      .catch(async (error) => {
        await page.screenshot({ path: ".lab/plans-failed.png" });
        throw error;
      });
  else if (process.argv.includes("--accounts"))
    await (
      await import("./accounts.mjs")
    )
      .accounts({ page, click, request, path })
      .catch(async (error) => {
        await page.screenshot({ path: ".lab/accounts-failed.png" });
        throw error;
      });
  else if (process.argv.includes("--library"))
    await (await import("./library.mjs")).library({ page, request, fixture });
  else if (process.argv.includes("--catalog"))
    await (await import("./catalog.mjs")).catalog({ page, click });
  else if (process.argv.includes("--beta"))
    await (
      await import("./beta.mjs")
    ).beta({ page, click, request, stop, start, path });
  else if (process.argv.includes("--design"))
    await (
      await import("./desktop-design.mjs")
    ).design({ page, click, request, path });
  else if (process.argv.includes("--compare"))
    await (
      await import("./desktop-compare.mjs")
    ).compare({ page, click, request, path });
  else if (process.argv.includes("--flow"))
    await (
      await import("./desktop-flow.mjs")
    ).flow({ page, click, request, path, start, stop });
  else if (process.argv.includes("--screen"))
    await (
      await import("./desktop-screen.mjs")
    ).screen({ page, click, request, path });
  else if (process.argv.includes("--settings"))
    await (
      await import("./desktop-settings.mjs")
    ).settings({ page, click, request, path });
  else if (process.argv.includes("--loop"))
    await (
      await import("./desktop-loop.mjs")
    ).loop({ page, click, request, path });
  else if (launch)
    await (
      await import("./launch.mjs")
    ).launch({ browser, request, path, fixture });
  else if (pretend)
    await (
      await import("./computer-use.mjs")
    )
      .computerUse({ page, request, path, start, stop, fixture })
      .catch(async (error) => {
        await page.screenshot({ path: ".lab/computer-use-failed.png" });
        throw error;
      });
  else if (assisting)
    await (
      await import("./assistant.mjs")
    ).assistant({ page, click, request, path, fixture, start, stop });
  else if (process.argv.includes("--counts-timing"))
    await (
      await import("./outcomes.mjs")
    ).countsTiming({ page, request, path });
  else if (ending)
    await (
      await import("./outcomes.mjs")
    )
      [ending]({ page, click, request, path, fixture, start, stop, crash })
      .catch(async (error) => {
        await page.screenshot({ path: ".lab/outcomes-failed.png" });
        throw error;
      });
  else if (mailing)
    await (
      await import(
        mailing === "email-rules"
          ? "./mail-permissions.mjs"
          : mailing === "email-outcomes"
            ? "./email-outcomes.mjs"
            : mailing === "email-editing"
              ? "./email-editing.mjs"
              : mailing === "email-review"
                ? "./email-review.mjs"
                : "./emails.mjs"
      )
    )
      [mailing]({ page, request, path, origin, fixture, start, stop })
      .catch(async (error) => {
        await page.screenshot({ path: ".lab/emails-failed.png" });
        throw error;
      });
  else if (managed)
    await (
      await import("./managed-apps.mjs")
    )
      .managedApps({ page, request, path, fixture, start, stop })
      .catch(async (error) => {
        await page.screenshot({ path: ".lab/managed-apps-failed.png" });
        throw error;
      });
  else if (process.argv.includes("--switching"))
    await (await import("./switching.mjs")).switching({ page, request, path });
  else if (process.argv.includes("--reliability"))
    await (
      await import("./reliability.mjs")
    ).reliability({ page, request, path, start, stop });
  else if (process.argv.includes("--edges"))
    await (
      await import("./desktop-edges.mjs")
    ).edges({ browser, page, click, request, path, start, stop });
  else if (tour)
    await (await import("./desktop-tour.mjs")).tour({ page, request, path });
  else if (process.argv.includes("--window"))
    await (
      await import("./chat-window.mjs")
    ).windowTest({ page, click, request, stop, start });
  else if (process.argv.includes("--experience"))
    await (await import("./experience.mjs")).testExperience({ page, click });
  else if (process.argv.includes("--engines"))
    await (
      await import("./engines.mjs")
    ).testEngines({ page, click, request, path, start, stop });
  else if (process.argv.includes("--team"))
    await (
      await import("./team.mjs")
    ).testTeam({ page, click, request, path, start, stop, crash });
  else if (process.argv.includes("--tasks"))
    await (
      await import("./tasks.mjs")
    ).testTasks({ page, click, request, path, origin, start, stop });
  else if (process.argv.includes("--rooms"))
    await (
      await import("./rooms.mjs")
    ).testRooms({ page, click, request, path, start, stop });
  else if (process.argv.includes("--daily"))
    await (
      await import("./daily.mjs")
    ).daily({ page, click, request, path, start, stop });
  else if (process.argv.includes("--services"))
    await (
      await import("./services.mjs")
    ).testServices({ path, request, browser });
  else if (process.argv.includes("--mobile"))
    await (
      await import("./mobile.mjs")
    ).testMobile({ browser, path, origin, request, start, stop });
  else if (process.argv.includes("--workspace"))
    await (
      await import("./workspace.mjs")
    ).testWorkspace({ page, click, request, path, origin, start, stop });
  else if (process.argv.includes("--routines"))
    await (
      await import("./routines.mjs")
    ).testRoutines({
      browser,
      page,
      click,
      request,
      path,
      origin,
      stop,
      start,
    });
  else if (
    process.argv.includes("--integrations") ||
    process.argv.includes("--public")
  )
    await testIntegrations({
      page,
      request,
      path,
      stop,
      start,
      crash,
      publicOnly: process.argv.includes("--public"),
    });
  else if (process.argv.includes("--desktop-agent"))
    await (
      await import("./desktop-agent.mjs")
    ).desktopAgent({
      page,
      request,
      stop,
      start,
      web: process.argv.includes("--web"),
    });
  else if (process.argv.includes("--computers"))
    await testComputers({ page, request, origin });
  else if (process.argv.includes("--reboot"))
    await verifyReboot({ page, request });
  else if (process.argv.includes("--choice"))
    await testChoice({ page, click, request, path, origin, stop, start });
  else if (process.argv.includes("--tools")) {
    await testTools({
      page,
      click,
      request,
      crash,
      start,
      path,
      pid: () => workerPid,
    });
  } else {
    const marker = randomUUID();
    const before = await page.locator(".turn p.reply").count();
    await send("Answer in one word. What is the capital of France?");
    await page.reload();
    await page.locator(".turn p.reply").nth(before).waitFor();
    await page
      .getByRole("button", { name: "Stop", exact: true })
      .waitFor({ state: "hidden" });
    assert.match(
      await page.locator(".turn p.reply").last().innerText(),
      /Paris/i,
    );
    console.log("Local reply survived reload");
    await send("/save " + marker);
    await page.locator('header .face [data-signal="review"]').waitFor();
    await click("Allow once");
    await wait("Saved to Library");
    await page.locator("header .face .signal").waitFor({ state: "detached" });
    await click("Library");
    await page.locator(".details").getByText(marker, { exact: true }).waitFor();
    await click("Activity");
    const body = { id: randomUUID(), text: "/save stale " + marker };
    assert.equal((await request("/send", body)).status, 202);
    assert.equal((await request("/send", body)).status, 200);
    await wait(body.text);
    await crash();
    console.log(
      "Injected worker crash during approval. Supervisor closed the cluster.",
    );
    await start();
    await page
      .locator(".turn")
      .filter({ hasText: body.text })
      .getByText("Posse closed before this was finished.")
      .waitFor();
    assert.equal((await request("/saved", body)).status, 409);
    await page.reload();
    await wait(body.text);
    assert.equal((await request("/saved", body)).status, 409);
    assert.equal(await page.getByText(body.text, { exact: true }).count(), 1);
    await click("Library");
    await page.locator(".details").getByText(marker, { exact: true }).waitFor();
    assert.equal(
      await page
        .locator(".details")
        .getByText("stale " + marker)
        .count(),
      0,
    );
    console.log(
      "Restart, persisted note, duplicate submission and stale approval passed",
    );
    await send("/save reject " + marker);
    await click("Deny");
    await wait("Note discarded");
    await send("Count from one to one hundred.");
    await click("Stop");
    await wait("Cancelled");
    await send("Answer in one word. What is the capital of Japan?");
    await page
      .locator(".turn p.reply")
      .nth(before + 1)
      .waitFor();
    await page
      .getByRole("button", { name: "Stop", exact: true })
      .waitFor({ state: "hidden" });
    // The words still appear one after another for a moment.
    await page
      .locator(".turn p.reply")
      .last()
      .filter({ hasText: /Tokyo/i })
      .waitFor();
    console.log("Denial, cancellation and next native turn passed");
    await click("Bot settings");
    const downloading = page.waitForEvent("download");
    await page.locator('[data-page="More settings"]').click();
    await click("Export conversation");
    const download = await downloading;
    const archive = JSON.parse(readFileSync(await download.path(), "utf8"));
    assert.equal(
      archive.events.filter((e) => e.kind === "saved" && e.value === marker)
        .length,
      1,
    );
    assert.equal(
      archive.events.filter((e) => e.run === body.id && e.kind === "user")
        .length,
      1,
    );
    assert.ok(
      !JSON.stringify(archive).includes(readFileSync(path + "owner", "utf8")),
    );
    console.log("Export verified");
    await click("Close");
    // An unused AI Scout moves to the standard engine at each start.
    assert.equal((await bot(request, "scout")).engine, "codex");
    await setEngine(path, "scout", "hermes");
    const scoutTab = await browser.newPage();
    scoutTab.setDefaultTimeout(25000);
    await scoutTab.goto(pathToFileURL(path + "open.html").href);
    const selectScout = async (p) => {
      await p
        .locator(".roster")
        .getByRole("button", { name: /AI Scout/ })
        .click();
      await p.getByLabel("Message AI Scout").waitFor();
    };
    await selectScout(scoutTab);
    const scoutInput = scoutTab.getByLabel("Message AI Scout");
    const scoutSend = async (text) => {
      await scoutInput.fill(text);
      await scoutTab.getByRole("button", { name: "Send", exact: true }).click();
      await scoutTab.getByText(text, { exact: true }).last().waitFor();
    };
    const ask = "Name the capital of Italy in one word.";
    const chiefQuestion = "Write three sentences about the ocean.";
    const asked = Date.now();
    await Promise.all([send(chiefQuestion), scoutSend(ask)]);
    for (const [tab, prompt] of [
      [scoutTab, ask],
      [page, chiefQuestion],
    ]) {
      const turn = tab.locator(".turn").filter({ hasText: prompt }).last();
      await turn
        .locator("p.reply")
        // Two bots share the local model, and a busy Mac takes its time.
        .waitFor({ timeout: 120000 })
        .then(() => console.log("Replied after", Date.now() - asked, "ms"))
        .catch(async (e) => {
          console.error("Shown instead:", await turn.innerText());
          throw e;
        });
      await tab
        .getByRole("button", { name: "Stop", exact: true })
        .waitFor({ state: "hidden" });
    }
    assert.match(
      await scoutTab.locator(".turn p.reply").last().innerText(),
      /Rome/i,
    );
    assert.equal(await page.getByText(ask, { exact: true }).count(), 0);
    assert.equal(
      await scoutTab.getByText(chiefQuestion, { exact: true }).count(),
      0,
    );
    const scoutNote = { id: randomUUID(), text: "/save Scout " + marker };
    assert.equal(
      (await request("/send?conversation=scout", scoutNote)).status,
      202,
    );
    assert.equal((await request("/saved", scoutNote)).status, 409);
    assert.equal(
      (await request("/engine?conversation=scout", { engine: "codex" })).status,
      409,
    );
    assert.equal((await request("/engine", { engine: "unknown" })).status, 400);
    await scoutTab.getByRole("button", { name: "Allow once" }).click();
    await scoutTab
      .getByRole("button", { name: "Library", exact: true })
      .click();
    await scoutTab
      .locator(".details")
      .getByText("Scout " + marker)
      .waitFor();
    await stop();
    await start();
    await scoutTab.reload();
    await selectScout(scoutTab);
    await scoutTab
      .locator(".turn")
      .getByText(scoutNote.text, { exact: true })
      .waitFor();
    await scoutSend("Answer in one word. What is the capital of Spain?");
    await scoutTab.locator(".turn").last().locator("p.reply").waitFor();
    await scoutTab
      .getByRole("button", { name: "Stop", exact: true })
      .waitFor({ state: "hidden" });
    assert.match(
      await scoutTab.locator(".turn p.reply").last().innerText(),
      /Madrid/i,
    );
    console.log("Concurrent turns, per-bot approval and Hermes restart passed");
    const scoutExport = async () =>
      await (
        await fetch(origin + "/export?conversation=scout", {
          headers: {
            authorization: "Bearer " + readFileSync(path + "owner", "utf8"),
          },
        })
      ).json();
    const snapshot = await scoutExport();
    assert.equal(snapshot.bot, "AI Scout");
    assert.equal(
      snapshot.events.some((e) => e.value === marker),
      false,
    );
    assert.equal(
      (await request("/clear?conversation=scout", scoutNote)).status,
      409,
    );
    await page.getByLabel("Message Chief of Staff").fill("draft for chief");
    await selectScout(page);
    assert.equal(await page.getByLabel("Message AI Scout").inputValue(), "");
    await page
      .locator(".turn")
      .getByText(scoutNote.text, { exact: true })
      .waitFor();
    await scoutTab.getByRole("button", { name: "Bot settings" }).click();
    const close = () =>
      scoutTab.getByRole("button", { name: "Close", exact: true }).click();
    // The engine may still be closing its last process. The controller waits
    // for that, so one try is enough.
    const use = async (target, ready) => {
      await scoutTab.getByRole("button", { name: "Use " + target }).click();
      await ready.waitFor();
      assert.equal(await scoutTab.getByText(/still closing/).count(), 0);
    };
    const switchEngine = async (target) => {
      const { generation } = await bot(request, "scout");
      const changed = await request("/engine?conversation=scout", {
        engine: target,
        generation,
      });
      assert.equal(changed.status, 200);
      assert.equal((await bot(request, "scout")).engine, target);
    };
    await scoutTab.locator('[data-page="Model"]').click();
    await scoutTab.getByLabel("Model for AI Scout").waitFor();
    assert.equal(await scoutTab.getByLabel(/^Engine/).count(), 0);
    await close();
    await switchEngine("codex");
    assert.equal(
      (
        await request("/send?conversation=scout", {
          id: randomUUID(),
          text: "stale",
        })
      ).status,
      409,
    );
    assert.equal(
      (await request("/engine?conversation=scout", { engine: "hermes" }))
        .status,
      409,
    );
    assert.deepEqual((await scoutExport()).events, snapshot.events);
    assert.ok(!readdirSync(path).includes("scout"));
    await stop();
    await start();
    await scoutTab.reload();
    await scoutTab
      .locator(".roster")
      .getByRole("button", { name: /AI Scout/ })
      .click();
    await scoutTab.locator(".model-chip", { hasText: "Qwen 2.5" }).waitFor();
    await scoutTab
      .locator(".turn")
      .getByText(scoutNote.text, { exact: true })
      .waitFor();
    const sentBefore = await scoutTab.locator(".turn").count();
    await scoutSend("Name the capital of France in one word.");
    await scoutTab
      .locator(".turn")
      .nth(sentBefore)
      .locator("p.reply")
      .waitFor();
    await scoutTab
      .getByRole("button", { name: "Stop", exact: true })
      .waitFor({ state: "hidden" });
    const switched = await scoutExport();
    assert.equal(switched.events.at(-1).kind, "done");
    assert.equal(switched.events.at(-1).engine, "codex");
    assert.equal(snapshot.events.at(-1).engine, "hermes");
    await switchEngine("hermes");
    await scoutTab
      .locator(".turn")
      .getByText(scoutNote.text, { exact: true })
      .waitFor();
    await scoutTab.getByRole("button", { name: "Bot settings" }).click();
    console.log(
      "Engine switching, stale sends, restart and history retention passed",
    );
    await scoutTab.locator('[data-page="More settings"]').click();
    await scoutTab.getByRole("button", { name: "Clear conversation" }).click();
    await scoutTab.getByRole("button", { name: "Delete permanently" }).click();
    for (const tab of [scoutTab, page])
      await tab.locator(".welcome .greeting").waitFor();
    assert.deepEqual((await scoutExport()).events, []);
    assert.equal(
      readdirSync(path).some((n) => /^scout(-[0-9]+)?$/.test(n)),
      false,
    );
    await click("Chief of Staff");
    assert.equal(
      await page.getByLabel("Message Chief of Staff").inputValue(),
      "draft for chief",
    );
    await click("Library");
    await page.locator(".details").getByText(marker, { exact: true }).waitFor();
    // Use the same first turn on the fresh native profile and check that
    // no prior Library text or partial failure is in its exported transcript.
    await scoutSend(ask);
    await scoutTab.locator(".turn p.reply").waitFor();
    await scoutTab
      .getByRole("button", { name: "Stop", exact: true })
      .waitFor({ state: "hidden" });
    assert.match(await scoutTab.locator(".turn p.reply").innerText(), /Rome/i);
    const fresh = await scoutExport();
    assert.equal(fresh.events.at(-1).kind, "done");
    assert.ok(!JSON.stringify(fresh).includes(marker));
    assert.equal(fresh.events.filter((e) => e.kind === "user").length, 1);
    console.log(
      "Scoped deletion, native profile removal and cross-tab reset passed",
    );
    const modelSelect = scoutTab.getByLabel("Model for AI Scout");
    const settings = scoutTab.getByRole("button", { name: "Bot settings" });
    await settings.click();
    await scoutTab.locator('[data-page="Model"]').click();
    const larger = "qwen-1.5b";
    const chosen = (id) =>
      modelSelect
        .locator(`[data-model="${id}"][aria-selected="true"]`)
        .waitFor();
    await chosen("auto");
    if (await modelSelect.locator('[data-model="qwen-1.5b"]').isEnabled()) {
      const data = {
        model: larger,
        provider: "mlx",
        auth: "api-key",
        generation: 0,
      };
      assert.equal((await request("/model", data)).status, 400);
      assert.equal(
        (
          await request("/model", {
            ...data,
            auth: "none",
            model: "../unknown",
          })
        ).status,
        400,
      );
      await modelSelect.locator('[data-model="qwen-1.5b"]').click();
      await modelSelect.waitFor({ state: "hidden" });
      await scoutTab.locator('[data-page="Model"]').click();
      await chosen(larger);
      await close();
      await stop();
      await start();
      await scoutTab.reload();
      await selectScout(scoutTab);
      await settings.click();
      await scoutTab.locator('[data-page="Model"]').click();
      await chosen(larger);
      await scoutTab
        .getByRole("button", { name: "Close", exact: true })
        .click();
      for (const engine of ["hermes", "codex"]) {
        if (engine === "codex") {
          await switchEngine("codex");
          await scoutTab.reload();
          await selectScout(scoutTab);
          await scoutTab.getByText("Qwen 2.5 1.5B").first().waitFor();
        }
        const turnCount = await scoutTab.locator(".turn").count();
        await scoutSend("Answer in one word. What is the capital of Germany?");
        await scoutTab
          .locator(".turn")
          .nth(turnCount)
          .locator("p.reply")
          .waitFor();
        await scoutTab
          .getByRole("button", { name: "Stop", exact: true })
          .waitFor({ state: "hidden" });
        const result = (await scoutExport()).events.at(-1);
        assert.equal(result.kind, "done");
        assert.equal(result.model, larger);
        assert.equal(result.engine, engine);
      }
      await click("Bot settings");
      await page.locator('[data-page="Model"]').click();
      await page
        .getByLabel("Model for Chief of Staff")
        .locator('[data-model="auto"][aria-selected="true"]')
        .waitFor();
      await click("Close");
      console.log(
        "Independent model choice, restart, both engines and unavailable auth rejection passed",
      );
    } else
      console.log("Optional 1.5B model absent. Skipping second-model checks.");
    await testFiles({ page, request, path, origin, crash, start });
  }
} finally {
  fixture?.close();
  await browser.close();
  await stop();
  rmSync(path, { recursive: true, force: true });
}
