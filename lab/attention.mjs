// What the dots, the words and the number on the Dock icon say about the same
// bots, with a controller inside the page that keeps reads like the real one.
//   npm run build && node --import tsx lab/attention.mjs
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { bot, openPage, workspace } from "./mac-page.mjs";

const browser = await chromium.launch();
const chats = () => [
  bot("main", "Chief"),
  bot("circle", "Circle", { avatar: 25 }),
  bot("droplet", "Droplet", { avatar: 26 }),
];
// Reads and unread replies as controller/tasks.ts counts them.
const keeping = () => {
  const real = window.fetch;
  const runs = (window.runs = []);
  window.lose = 0;
  window.reply = (bot, seq, status = "done") => {
    runs.push({ bot, seq, status, seen: false });
    mock.push(bot, [
      { seq: seq - 2, kind: "user", run: bot + seq, value: "Question " + seq },
      { seq: seq - 1, kind: "text", run: bot + seq, value: "Answer " + seq },
      { seq, kind: status, run: bot + seq, value: "" },
    ]);
  };
  window.fetch = async (input, init = {}) => {
    if (!String(input).startsWith("/tasks")) return real(input, init);
    const body = JSON.parse(init.body);
    if (body.op === "read") {
      if (window.lose-- > 0) throw TypeError("Load failed");
      const read = runs.filter(
        (r) => r.bot === body.bot && !r.seen && r.seq <= body.through,
      );
      for (const r of read) r.seen = true;
      return new Response(JSON.stringify({ changed: read.length }));
    }
    const open = runs.filter((r) => !r.seen);
    mock.counts = {
      ...mock.counts,
      updated: [...new Set(open.map((r) => r.bot))],
      updates: open.length,
      ended: Object.fromEntries(
        open.map((r) => [r.bot, { status: r.status, run: r.bot + r.seq }]),
      ),
    };
    return real(input, init);
  };
};
async function check(name, run, options = {}) {
  const page = await openPage(browser, workspace(chats()), {
    before: keeping,
    ...options,
  });
  await page.locator(".composer").waitFor();
  const row = (title) => page.locator(`.roster button[title="${title}"]`);
  const dots = () =>
    page
      .locator(".roster button[data-update]")
      .evaluateAll((rows) => rows.map((r) => r.title));
  const open = async (title) => {
    await row(title).click();
    await page.getByLabel("Message " + title).waitFor();
  };
  // Every list and number has caught up with the counts by then.
  const settle = async (wanted, title) => {
    await page
      .waitForFunction(
        ([wanted, title]) =>
          document.title === title &&
          JSON.stringify(
            [...document.querySelectorAll(".roster button[data-update]")].map(
              (r) => r.title,
            ),
          ) === JSON.stringify(wanted),
        [wanted, title],
        { timeout: 9000 },
      )
      .catch(() => {});
    assert.deepEqual([await dots(), await page.title()], [wanted, title], name);
  };
  await run({ page, row, open, settle });
  assert.deepEqual(page.problems, [], name);
  await page.context().close();
  return name;
}
const cases = [
  check("reading a chat clears its own dot only", async (t) => {
    await t.open("Circle");
    await t.page.evaluate(() => reply("droplet", 10));
    await t.settle(["Droplet"], "(1) Posse");
    await t.open("Droplet");
    await t.settle([], "Posse");
    await t.open("Circle");
    await t.settle([], "Posse");
  }),
  check("a reply that was watched stays read after leaving", async (t) => {
    await t.open("Circle");
    await t.page.evaluate(() => reply("circle", 10));
    await t.page.getByText("Answer 10").first().waitFor();
    await t.page.waitForFunction(() => runs[0].seen, null, { timeout: 9000 });
    await t.open("Droplet");
    await t.settle([], "Posse");
  }),
  check("a lost “read” is said again while the chat is open", async (t) => {
    await t.open("Circle");
    await t.page.evaluate(() => {
      window.lose = 1;
      reply("circle", 10);
    });
    await t.page.getByText("Answer 10").first().waitFor();
    await t.page.waitForFunction(() => runs[0].seen, null, { timeout: 9000 });
    await t.open("Droplet");
    await t.settle([], "Posse");
  }),
  check("one bot counts once, for a reply and a question", async (t) => {
    await t.page.evaluate(() => {
      reply("droplet", 10);
      reply("droplet", 20);
      mock.counts.approvals = { droplet: "Send message" };
      mock.counts.current = { droplet: "running" };
      mock.counts.working = 1;
    });
    await t.settle(["Droplet"], "(1) Posse");
    await t.row("Droplet").getByText("Needs your OK").waitFor();
    // The words beside the search say what is waiting, not only what is busy.
    await t.page.getByRole("button", { name: "Find a bot" }).click();
    assert.equal(
      await t.page.locator(".task-link small").innerText(),
      "1 to review",
    );
    // Reading the replies leaves the question.
    await t.open("Droplet");
    await t.settle([], "Posse");
    await t.open("Circle");
    await t.settle([], "(1) Posse");
    await t.page.evaluate(() => {
      mock.counts.approvals = {};
      mock.counts.current = {};
      mock.counts.working = 0;
    });
    await t.settle([], "Posse");
  }),
  check(
    "a chat marked as unread has a dot and is counted",
    async (t) => {
      await t.settle(["Circle"], "(1) Posse");
      await t.open("Circle");
      await t.settle([], "Posse");
    },
    { preferences: { unreadBots: ["circle"] } },
  ),
  check(
    "a muted bot keeps its dot and stays out of the number",
    async (t) => {
      await t.page.evaluate(() => reply("circle", 10));
      await t.settle(["Circle"], "Posse");
    },
    { preferences: { mutedBots: ["circle"] } },
  ),
];
const results = await Promise.allSettled(cases);
await browser.close();
for (const r of results)
  console.log(
    r.status === "fulfilled"
      ? "ok   " + r.value
      : "FAIL " + r.reason.message.split("\n").slice(0, 14).join(" "),
  );
if (results.some((r) => r.status === "rejected")) process.exitCode = 1;
else console.log("Dots, words and the Dock number agree");
