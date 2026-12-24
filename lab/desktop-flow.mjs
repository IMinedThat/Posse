import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import {
  conversations,
  database,
  emit,
  exchanges,
  mockComputer,
  roster,
  schedules,
  seed,
  settle,
} from "./design-fixture.mjs";

// One interaction from reading to acting and back, on the real controller with
// fictional rows. Nothing here may send a message or lose the draft.
export async function flow(context) {
  const { page, request, path } = context;
  const errors = [],
    sends = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (/\/(send|saved|write|denied|cancelled)\?/.test(r.url()))
      sends.push(r.url());
  });
  const ids = await roster(request);
  const db = await database(path);
  try {
    for (let i = 0; i < 12; i++) {
      const [q, a] = exchanges[i % exchanges.length];
      await seed(db, "main", i + 1 + ". " + q, a + "\n\n" + a, i - 300);
    }
    await conversations(db, ids);
    await schedules(request, ["Weekly review", "Month end"]);
    const computer = await mockComputer(page);
    // FLOW_OUT keeps a few states for review under the ignored .lab folder.
    const out = process.env.FLOW_OUT && ".lab/" + process.env.FLOW_OUT;
    if (out) mkdirSync(out, { recursive: true });
    const shot = (name) =>
      out &&
      page.screenshot({
        path: out + "/" + name + ".png",
        animations: "disabled",
      });
    const shared = { ...context, shot, db, ids, sends, computer };
    await reading(shared);
    await presence(shared);
    await longChat(shared);
  } finally {
    await db.end().catch(() => {});
  }
  assert.deepEqual(errors, []);
}

// Follow one character through every reflow, remount and bot switch.
async function mark(page) {
  await page.evaluate(() => {
    const pane = document.querySelector(".direct article");
    const box = pane.getBoundingClientRect();
    const reply = [...pane.querySelectorAll(".reply")].find(
      (el) => el.getBoundingClientRect().bottom > box.top + 90,
    );
    const top = Math.max(box.top + 80, reply.getBoundingClientRect().top + 16);
    const point = document.caretRangeFromPoint(
      reply.getBoundingClientRect().left + 30,
      top,
    );
    window.texts = (turn) => {
      const walk = document.createTreeWalker(
        document.getElementById(turn),
        NodeFilter.SHOW_TEXT,
      );
      const nodes = [];
      while (walk.nextNode()) nodes.push(walk.currentNode);
      return nodes;
    };
    const turn = reply.closest(".turn").id;
    window.marked = {
      turn,
      index: window.texts(turn).indexOf(point.startContainer),
      offset: point.startOffset,
    };
    if (window.marked.index < 0) throw Error("No text under the header");
  });
}
const position = (page) =>
  page.evaluate(() => {
    const { turn, index, offset } = window.marked;
    const range = document.createRange();
    const node = window.texts(turn)[index];
    range.setStart(node, offset);
    range.setEnd(node, offset + 1);
    return range.getBoundingClientRect().top;
  });
async function layout(page) {
  const m = await page.evaluate(() => {
    const box = (s) => document.querySelector(s)?.getBoundingClientRect();
    const title = box(".direct .chat-name"),
      pane = box(".direct"),
      share = box('.direct [aria-label="Share"]'),
      composer = box(".direct .composer"),
      reply = box(".response .reply");
    return {
      scroll: document.documentElement.scrollWidth - innerWidth,
      off: Math.abs(title.x + title.width / 2 - pane.x - pane.width / 2),
      clear: share.x - title.right,
      edge: Math.abs(composer.x - reply.x),
      widths: [
        box("aside").width,
        pane.width,
        box(".details")?.width ?? 0,
        composer.width,
      ].map(Math.round),
    };
  });
  assert(m.scroll <= 0, "page scrolls sideways");
  assert(m.off < 1, "title left its center by " + m.off);
  assert(m.clear > 4, "title overlaps Share");
  assert(m.edge <= 1, "composer and bubbles share an edge");
  return m.widths;
}

async function reading({ page, click, db, sends, shot }) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  const total = async () =>
    (await db.query("SELECT count(*)::int n FROM runs")).rows[0].n;
  const runs = await total();
  await page.setViewportSize({ width: 1440, height: 994 });
  await page.reload();
  await page.locator(".turn").nth(15).waitFor();
  await page.locator(".schedule-line").nth(2).waitFor();
  const field = page.getByLabel("Message Chief of Staff");
  const half = "Before you publish, could you check that the";
  await field.fill(half);
  const pane = page.locator(".direct article");
  const atEnd = () =>
    pane.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  assert((await atEnd()) < 2, "opens at the latest reply");
  await field.fill(half + "\n\n\n\n\n");
  await page.waitForTimeout(120);
  assert((await atEnd()) < 2, "follows the end while the composer grows");
  await field.fill(half);
  await page.waitForTimeout(120);
  assert((await atEnd()) < 2);

  await page.mouse.move(700, 500);
  await page.mouse.wheel(0, -1700);
  await button("Jump to latest").waitFor();
  await page.waitForTimeout(200);
  await mark(page);
  const start = await position(page);
  const steady = async (label) => {
    await page.waitForTimeout(120);
    const now = await position(page);
    assert(Math.abs(now - start) < 2, label + " moved " + (now - start));
  };
  const open = await layout(page);
  for (let i = 0; i < 10; i++) {
    await click("Hide details");
    await steady("hide " + i);
    await layout(page);
    await click("Show details");
    await steady("show " + i);
    assert.deepEqual(await layout(page), open);
    assert.equal(await field.inputValue(), half);
  }
  await click("Show all 6");
  assert.equal(await page.locator(".schedule-line").count(), 6);
  await steady("schedules");
  await click("Show less");
  for (const [width, height] of [
    [1060, 720],
    [1440, 994],
  ]) {
    await page.setViewportSize({ width, height });
    await steady("window " + width);
    await layout(page);
  }

  // Open an earlier result, then return to the same line.
  await click("Show more");
  const older = page
    .locator(".activity-list button.entry")
    .filter({ hasText: "3. Great. Have the team" });
  await older.click();
  await page.locator(".turn.task-focus").waitFor();
  await page.waitForTimeout(200);
  assert(Math.abs((await position(page)) - start) > 100, "went to the result");
  await shot("history");
  await click("Back to where you were");
  await steady("return");
  assert.equal(await button("Back to where you were").count(), 0);

  // Another conversation and back.
  await page.locator('.row[title="Atlas Research"]').click();
  await page.getByText("Competitor comparison is ready").last().waitFor();
  await page.locator(".chief").click();
  await page.locator(".turn").nth(15).waitFor();
  await page.waitForTimeout(400);
  await steady("another bot");
  assert.equal(await field.inputValue(), half);
  await click("Jump to latest");
  await button("Jump to latest").waitFor({ state: "hidden" });
  assert((await atEnd()) < 2);

  // Streamed text follows the end, but a small scroll up is enough to stay.
  const live = await seed(db, "main", "Keep going", "", 240, "running");
  const stream = async (n) => {
    for (let i = 0; i < n; i++) {
      await emit(db, live, "text", "Another line of the reply.\n\n");
      await page.waitForTimeout(170);
    }
  };
  await stream(5);
  await page.waitForTimeout(300);
  assert((await atEnd()) < 2, "follows streamed text");
  await page.mouse.move(700, 500);
  await page.mouse.wheel(0, -40);
  await button("Jump to latest").waitFor();
  await stream(5);
  await page.waitForTimeout(300);
  assert((await atEnd()) > 100, "leaves a reader alone while streaming");
  await click("Jump to latest");
  await settle(db, live, "done", "done");
  await page.waitForTimeout(400);
  assert((await atEnd()) < 2);

  // Reply tools never move the text and stay reachable by keyboard.
  const last = page.locator(".response").last();
  const text = last.locator(".reply");
  await page.mouse.move(1, 1);
  const idle = await text.boundingBox();
  await last.hover();
  assert.deepEqual(await text.boundingBox(), idle);
  const more = last.getByRole("button", { name: "More reply actions" });
  await more.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu", { name: "Reply actions" });
  await menu.waitFor();
  assert(await menu.getByRole("menuitem", { name: "Pin reply" }).count());
  await shot("reply-menu");
  await page.keyboard.press("End");
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  assert(await more.evaluate((el) => el === document.activeElement));
  await more.click();
  await menu.waitFor();
  await more.click();
  await menu.waitFor({ state: "detached" });
  assert.equal(await field.inputValue(), half);
  assert.equal(await total(), runs + 1);
  assert.deepEqual(sends, []);
  await field.fill("");
  console.log("Reading position, draft and layout held", {
    "roster, chat, details, composer": open,
  });
}

// The same state in the list, title, inspector and thread, from stored events.
async function presence(context) {
  const { page, click, db, ids, shot, start, stop, path } = context;
  const signals = () =>
    page.evaluate(() =>
      [".chief", ".chat-name", ".profile-id"].map(
        (s) => document.querySelector(s + " .signal")?.dataset.signal ?? "none",
      ),
    );
  const everywhere = async (signal) => {
    await page.waitForFunction(
      (s) => document.querySelector(".chat-name .signal")?.dataset.signal === s,
      signal,
    );
    assert.deepEqual(await signals(), [signal, signal, signal]);
  };
  const heading = page.locator(".section-title").first();
  const still = (await heading.boundingBox()).y;
  const run = await seed(
    db,
    "main",
    "Check the launch page",
    "",
    300,
    "running",
  );
  const line = page.locator(".progress [role=status]");
  await line.getByText("Thinking", { exact: true }).waitFor();
  await everywhere("working");
  assert.equal((await heading.boundingBox()).y, still, "the list stays put");
  await emit(db, run, "computer", "private");
  await line.getByText("Connecting to the desktop").waitFor();
  await emit(db, run, "tool", "Filling Password for alex@example.com…");
  await line.getByText("Filling in a field").waitFor();
  await everywhere("computer");
  await page.getByRole("button", { name: "Watch live" }).waitFor();
  assert.equal(await page.getByText("alex@example.com").count(), 0);
  await shot("working");
  const row = (await page.locator(".progress").boundingBox()).y;
  await emit(db, run, "text", "The page is ready.");
  const reply = page.locator(".turn").last().locator(".reply");
  await reply.waitFor();
  await page.waitForTimeout(250);
  assert.equal(await page.locator(".progress").count(), 0);
  assert(
    Math.abs((await reply.boundingBox()).y - row) < 3,
    "replaces in place",
  );
  await everywhere("working");
  await settle(db, run, "done");
  await page.locator(".chat-name .signal").waitFor({ state: "detached" });

  // Several bots at once. A review keeps its words, shape and place.
  const penny = page.locator('.row[title="Penny Finance"]');
  for (let i = 0; i < 9; i++)
    await seed(db, ids[1], "Question " + i, "Answer.\n\n".repeat(8), 10 + i);
  const review = await seed(
    db,
    ids[1],
    "/save Budget approved",
    "",
    60,
    "review",
  );
  await emit(db, review, "review", "Budget approved");
  const quill = await seed(db, ids[4], "Draft it", "", 60, "running");
  await seed(db, ids[2], "Sort these", "", 60, "queued");
  await penny.getByText("Review needed").waitFor();
  await page
    .locator('.row[title="Quill Writer"]')
    .getByText("Working", { exact: true })
    .waitFor();
  await page
    .locator('.row[title="Iris Inbox"]')
    .getByText("Waiting to start")
    .waitFor();
  assert.equal(await penny.locator(".signal").innerText(), "!");
  await penny.click();
  const decision = page.locator(".decision");
  await decision.waitFor();
  await page.mouse.move(700, 500);
  await page.mouse.wheel(0, -1200);
  const back = page.getByRole("button", { name: /^Review needed, go to/ });
  await back.waitFor();
  await shot("review");
  await back.click();
  await page.getByText("Allow once").waitFor();
  await page.locator(".chief").click();
  await penny.getByText("Review needed").waitFor();

  // A failed reply shows on the face as well as in words.
  const juno = page.locator('.row[title="Juno Travel"]');
  const flights = await seed(db, ids[3], "Find flights", "", 401, "running");
  await juno.locator('[data-mood="working"]').waitFor();
  await settle(db, flights, "error", "error");
  await juno.locator('[data-mood="stuck"]').waitFor();
  await juno.getByText("Couldn’t reply").waitFor();

  // Nobody touches the window for a few minutes, so idle bots doze off.
  await page.evaluate(() => {
    const later = window.setTimeout;
    window.setTimeout = (run, wait, ...rest) =>
      later(run, wait === 180_000 ? 50 : wait, ...rest);
  });
  await page.mouse.move(702, 502);
  const sleeper = page.locator('.row[title="AI Scout"] .face');
  await sleeper.locator(".lids").waitFor();
  assert.equal(await juno.locator(".lids").count(), 0);
  assert(
    await sleeper.evaluate((face) => {
      const [body, eyes] = [face, face.querySelector(".lids path")].map((n) =>
        n.getBoundingClientRect(),
      );
      return (
        eyes.left > body.left &&
        eyes.right < body.right &&
        eyes.top > body.top &&
        eyes.bottom < body.bottom
      );
    }),
    "closed eyes sit on the face",
  );
  await shot("asleep");
  await page.reload();
  await sleeper.waitFor();
  await penny.getByText("Review needed").waitFor();

  // Motion is decoration. Without it every mark is still there.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(200);
  assert.equal(
    await page.evaluate(
      () =>
        document.getAnimations().filter((a) => a.playState === "running")
          .length,
    ),
    0,
    "nothing moves under reduced motion",
  );
  assert.equal(await penny.locator(".signal").innerText(), "!");
  await page.emulateMedia({ reducedMotion: "no-preference" });

  // Losing the controller says nothing about the work.
  const field = page.getByLabel("Message Chief of Staff");
  await field.fill("Keep this draft");
  const long = await seed(db, "main", "Compare both plans", "", 400, "running");
  await line.getByText("Thinking", { exact: true }).waitFor();
  await db.end();
  await stop();
  await line.getByText(/^Reconnecting · last seen thinking/).waitFor();
  assert.equal(
    await page
      .locator('.row[title="Quill Writer"]')
      .getByText("Working", { exact: true })
      .count(),
    1,
  );
  assert.equal(await field.inputValue(), "Keep this draft");
  await shot("offline");
  await start();
  await click("Edit and try again");
  assert.equal(await field.inputValue(), "Keep this draft\nCompare both plans");
  await field.fill("");
  const again = await database(path);
  const { rows } = await again.query(
    "SELECT status FROM runs WHERE id = ANY($1)",
    [[long, quill]],
  );
  console.log("After a restart", rows.map((r) => r.status).join(", "));
  await again.end();
  console.log(
    "One state per bot, truthful steps, review path and reconnect held",
  );
}

// A long chat opens at its newest part. The rest joins it on the way up, or
// when a link points there, without moving the line being read.
async function longChat({ page, path }) {
  const db = await database(path);
  await db.query(
    `WITH made AS (
       INSERT INTO runs(id,conversation,prompt,status,created)
       SELECT gen_random_uuid(),'main','Old question '||n,'done',now()-interval '40 days'+n*interval '1 minute'
       FROM generate_series(1,200) n RETURNING id,prompt,created)
     INSERT INTO events(run,kind,value)
     SELECT id,kind,CASE kind WHEN 'user' THEN prompt WHEN 'text' THEN 'Answer to '||prompt ELSE '' END
     FROM made CROSS JOIN (VALUES(1,'user'),(2,'text'),(3,'done')) k(o,kind) ORDER BY created,o`,
  );
  await db.end();
  await page.reload();
  const last = page.locator(".turn .mine", { hasText: "Old question 200" });
  await last.waitFor();
  await page.waitForTimeout(300);
  const pane = page.locator(".direct article");
  const turns = () => page.locator(".turn").count();
  assert.equal(await turns(), 60, "only the newest part is drawn");
  assert(
    (await pane.evaluate(
      (el) => el.scrollHeight - el.scrollTop - el.clientHeight,
    )) < 2,
    "a long chat opens at the end",
  );
  await page.mouse.move(700, 400);
  // Reading upwards keeps the text under the eyes where it is.
  for (let i = 0; i < 60 && (await turns()) === 60; i++) {
    await page.mouse.wheel(0, -400);
    await page.waitForTimeout(30);
  }
  assert.equal(await turns(), 120, "earlier messages joined");
  const seen = await pane.evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    const turn = [...el.querySelectorAll(".turn")].find(
      (t) => t.getBoundingClientRect().top > top + 80,
    );
    window.reading = turn;
    return [turn.getBoundingClientRect().top, el.scrollTop];
  });
  assert(seen[1] > 900, "the added part sits above the reader");
  await page.waitForTimeout(200);
  const now = await page.evaluate(
    () => window.reading.getBoundingClientRect().top,
  );
  assert(Math.abs(now - seen[0]) < 2, "the line being read moved");
  // A link from search reaches a message that isn't drawn yet.
  await page.keyboard.press("Meta+k");
  const search = page.getByRole("dialog");
  await search.getByRole("textbox").first().fill("Old question 7");
  await search.getByText("Old question 7", { exact: true }).first().click();
  await page
    .locator(".turn.task-focus", { hasText: "Old question 7" })
    .waitFor();
  // The button does the same for a keyboard.
  const count = await turns();
  assert(count > 120, "the way to the message was drawn");
  console.log("A long chat opened at the end, grew upwards and reached a link");
}
