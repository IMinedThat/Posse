// After applying the integration patch and building, run with node --import tsx.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { bot, workspace, openPage } from "./mac-page.mjs";
const browser = await chromium.launch();
try {
  const ask = "11111111-1111-4111-8111-111111111111";
  const step = {
    n: 1,
    state: "asks",
    ask,
    write: false,
    title: "Find tasks",
    service: "Todoist",
    asked: [["Filter", "today"]],
    why: "Review this read.",
  };
  const events = ["user", "step"].map((kind, i) => ({
    kind,
    seq: 20 + i,
    run: "demo",
    created: "2026-12-25T09:00:00Z",
    value: i ? JSON.stringify(step) : "Check tasks",
  }));
  const page = await openPage(
    browser,
    workspace([bot("main", "Scout")], { events: { main: events } }),
  );
  const card = page.getByRole("group", { name: "Find tasks" });
  await card.getByText("Review this read.").waitFor();
  await card.getByRole("button", { name: "Allow", exact: true }).click();
  assert.deepEqual(
    await page.evaluate(() =>
      mock.calls
        .filter((c) => c.body.op === "decide")
        .map((c) => [c.bot, c.body.id, c.body.allow]),
    ),
    [["main", ask, true]],
  );
  assert.deepEqual(page.problems, []);
  console.log("The read card requested a single approval for its own bot");
} finally {
  await browser.close();
}
