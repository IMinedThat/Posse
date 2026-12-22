import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

// Run only via live.mjs. Its embedded server and browser use disposable data.
export async function endurance({
  page,
  request,
  origin,
  start,
  stop,
  crash,
  send,
}) {
  const overnight = process.argv.includes("--overnight");
  const rounds = overnight ? 16000 : 1000;
  const started = Date.now();
  const durations = [];
  const roster = async () => {
    const response = await request("/bots", { op: "list" });
    assert.equal(response.status, 200);
    return response.json();
  };
  const initial = await roster();
  assert.ok(initial.workspace && initial.bots.length);
  const draft = "Keep this draft through restarts";
  const input = page.getByPlaceholder("Message Chief of Staff");
  await send("What is the capital of Italy? Reply in one word.");
  await page
    .locator(".turn .response .reply")
    .first()
    .waitFor({ timeout: 60000 });
  await input.fill(draft);
  for (let i = 0; i < rounds; i++) {
    if (i > 0 && i % (rounds / 10) === 0) {
      const n = i / (rounds / 10);
      await (n % 2 ? stop() : crash());
      await start();
      await page.waitForFunction(() =>
        document.querySelector('.composer button[aria-label="Send"]:enabled'),
      );
      assert.equal(await input.inputValue(), draft);
      assert.equal(await page.locator(".turn .response .reply").count(), 1);
      console.log("Restart", n, "passed at round", i);
    }
    const t = Date.now();
    const [bots, tasks, denied] = await Promise.all([
      roster(),
      request("/tasks", { op: "counts" }),
      fetch(origin + "/bots", {
        method: "POST",
        body: '{"op":"list"}',
        signal: AbortSignal.timeout(8000),
      }),
    ]);
    await Promise.all([tasks.text(), denied.text()]);
    assert.equal(bots.workspace, initial.workspace);
    assert.equal(tasks.status, 200);
    assert.equal(denied.status, 401);
    durations.push(Date.now() - t);
    if (overnight) await delay(1500);
  }
  durations.sort((a, b) => a - b);
  console.log({
    rounds,
    seconds: Math.round((Date.now() - started) / 1000),
    p95ms: durations[Math.floor(0.95 * rounds)],
    maxms: durations.at(-1),
  });
}
