import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import {
  conversations,
  database,
  pointAt,
  roster,
  schedules,
  showPointer,
} from "./design-fixture.mjs";

// Makes the README pictures and recording in build/walkthrough, using only the
// temporary workspace created by lab/live.mjs. The roster, history and schedules
// are sample data. The delegated work, schedule and saved note are real and run
// on the local model. Review the results before replacing anything in docs.
export async function walkthrough({ page, click, request, path }) {
  const wait = (ms) => page.waitForTimeout(ms);
  const out = "build/walkthrough";
  mkdirSync(out, { recursive: true });
  const snap = (name, from = page) =>
    from.screenshot({
      path: out + "/" + name + ".png",
      animations: "disabled",
      style: "#pointer { visibility: hidden; }",
    });
  const ids = await roster(request);
  const db = await database(path);
  await conversations(db, ids);
  await db.end();
  await schedules(request);

  // The still is larger than the recording, so it gets its own window.
  const still = await page
    .context()
    .browser()
    .newPage({
      viewport: { width: 1440, height: 994 },
    });
  await still.goto(pathToFileURL(path + "open.html").href);
  await still.locator(".turn").nth(3).waitFor();
  await still.locator(".schedule-line").first().waitFor();
  await wait(1200);
  await snap("posse-desktop", still);
  await still.close();

  await showPointer(page);
  await page.mouse.move(640, 420);
  await page.reload();
  await page.locator(".turn").nth(3).waitFor();
  await click("Settings");
  await page.getByRole("radio", { name: "Light", exact: true }).check();
  await click("Close");
  await wait(600);
  // The recording covers the setup too. Keep what follows.
  const began = Date.now();
  await wait(1500);
  const press = (target) => pointAt(page, target);
  const field = page.locator(".composer textarea");
  const say = async (text) => {
    await press(field);
    await field.pressSequentially(text, { delay: 32 });
    await wait(500);
    await press("Send");
  };

  await say(
    "Ask Atlas Research to compare Paris and Rome in one sentence, then ask Quill Writer to write a short travel tip.",
  );
  const note = page.locator(".team-note").last();
  await note.waitFor({ timeout: 60000 });
  await wait(700);
  await press(note.locator("summary"));
  await note.getByText(/2 of 2 done$/).waitFor({ timeout: 180000 });
  await page
    .locator(".composer")
    .getByRole("button", { name: "Stop", exact: true })
    .waitFor({ state: "hidden", timeout: 180000 });
  await page
    .locator(".task-alerts")
    .waitFor({ state: "hidden", timeout: 20000 });
  await page.mouse.move(247, 640, { steps: 12 });
  await wait(1500);
  await snap("team");

  await say("Every weekday at 8 am, summarize yesterday.");
  await wait(1100);
  await press("Confirm schedule");
  await page.locator(".schedule-receipt").waitFor();
  await wait(1700);
  await say("/save The launch is on Friday");
  await wait(900);
  await press("Allow once");
  await page.getByText("Saved to Library", { exact: true }).waitFor();
  await wait(1400);

  await press("Marketplace");
  const search = page.getByPlaceholder("Find integrations");
  await search.waitFor();
  await wait(1200);
  await snap("marketplace");
  await search.pressSequentially("Docs", { delay: 140 });
  await wait(1300);
  await press("Close");
  await wait(1500);
  assert.equal(await page.locator(".turn .bad").count(), 0);
  const recording = page.video();
  const seconds = (Date.now() - began) / 1000;
  await page.close();
  execFileSync("ffmpeg", [
    ...["-loglevel", "error", "-y"],
    ...["-sseof", "-" + seconds, "-i", await recording.path()],
    ...["-vf", "setpts=0.72*PTS,fps=24", "-map_metadata", "-1"],
    ...["-pix_fmt", "yuv420p", "-c:v", "libx264", "-crf", "20"],
    ...["-movflags", "+faststart", out + "/posse.mp4"],
  ]);
}
