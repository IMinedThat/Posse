import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import {
  conversations,
  database,
  mockComputer,
  pointAt,
  roster,
  schedules,
  showPointer,
} from "./design-fixture.mjs";

// Records one visit from request to result for private review. The team runs on
// the local model. The roster and history are fictional and the computer is a
// stand-in. TOUR_OUT names a directory under the ignored .lab folder.
export async function tour({ page, request, path }) {
  const out = ".lab/" + (process.env.TOUR_OUT || "tour");
  mkdirSync(out, { recursive: true });
  const ids = await roster(request);
  const db = await database(path);
  await conversations(db, ids);
  await db.end();
  await schedules(request);
  await mockComputer(page);
  await showPointer(page);
  const press = (target) => pointAt(page, target);
  const field = page.locator(".composer textarea");
  const say = async (text) => {
    await press(field);
    await field.pressSequentially(text, { delay: 26 });
    await page.waitForTimeout(400);
    await press("Send");
  };
  await page.mouse.move(700, 500);
  await page.reload();
  await page.locator(".turn").nth(3).waitFor();
  await page.locator(".schedule-line").first().waitFor();
  await page.waitForTimeout(1800);

  // Ask, and see who is working without leaving the chat.
  await say(
    "Split this across my team: compare Paris and Rome in one sentence, then write a short travel tip.",
  );
  const note = page.locator(".team-note").last();
  await note.waitFor({ timeout: 60000 });
  await page.waitForTimeout(900);
  await press(note.locator("summary"));

  // Step in on the computer while they work, then hand it back.
  await press("View Chief of Staff’s computer");
  await page.locator(".computer img").waitFor();
  await page.waitForTimeout(1500);
  await press("Take control");
  await page.getByText("You’re in control").waitFor();
  await page.waitForTimeout(1500);
  await press("Return control");
  await page.getByText("Control returned").waitFor();
  await page.waitForTimeout(1300);
  await press("Close");
  await note.getByText(/done$/).waitFor({ timeout: 180000 });
  await page
    .locator(".composer")
    .getByRole("button", { name: "Stop", exact: true })
    .waitFor({ state: "hidden", timeout: 180000 });
  await page.waitForTimeout(2200);

  // Make something recurring, then keep a result.
  await say("Every weekday at 8 am, summarize yesterday.");
  await page.waitForTimeout(900);
  await press("Confirm schedule");
  await page.locator(".schedule-receipt").waitFor();
  await page.waitForTimeout(1700);
  await say("/save The launch is on Friday");
  await page.waitForTimeout(800);
  await press("Allow once");
  await page.getByText("Saved to Library", { exact: true }).waitFor();
  await page.waitForTimeout(700);
  await press("Open Library");
  await page.waitForTimeout(1500);
  await press("Activity");

  // Settings stay one step deep and return to the same place.
  await press("Bot settings");
  await page.waitForTimeout(900);
  await press(page.locator('[data-page="Model"]'));
  await page.waitForTimeout(1100);
  await press("Go back");
  await page.waitForTimeout(600);
  await press("Close");
  await page.waitForTimeout(1600);
  assert.equal(
    await field.getAttribute("placeholder"),
    "Message Chief of Staff",
  );
  const recording = page.video();
  await page.close();
  execFileSync("ffmpeg", [
    ...["-loglevel", "error", "-y", "-i", await recording.path()],
    ...["-pix_fmt", "yuv420p", "-c:v", "libx264", "-crf", "20"],
    ...["-movflags", "+faststart", out + "/tour.mp4"],
  ]);
  console.log("Recorded " + out + "/tour.mp4");
}
