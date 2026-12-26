import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import {
  conversations,
  database,
  emit,
  mockComputer,
  roster,
  seed,
} from "./design-fixture.mjs";

// Asking, delegating, deciding and coming back without leaving the chat.
// Plans, side chats and group rounds are fictional rows. Schedules, notes and
// approvals go through the real controller, and no model runs.
export async function loop({ page, click, request, path }) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const ids = await roster(request);
  const [quill, patch] = [ids[4], ids[7]];
  const db = await database(path);
  const out = process.env.FLOW_OUT && ".lab/" + process.env.FLOW_OUT;
  if (out) mkdirSync(out, { recursive: true });
  const shot = async (name) => {
    if (!out) return;
    await page.waitForTimeout(300);
    await page.screenshot({
      path: out + "/loop-" + name + ".png",
      animations: "disabled",
    });
  };
  const plan = (id, goal, parts, state, minute, final) =>
    db.query(
      "INSERT INTO team_plans(id,source,goal,members,steps,state,created) VALUES($1,'main',$2,$3,$4,$5,date_trunc('day',now())+interval '9 hours'+$6*interval '1 minute')",
      [
        id,
        goal,
        ["main", quill, patch].sort(),
        JSON.stringify([
          ...parts.map(([bot, text, run]) => ({ bot, text, after: [], run })),
          { bot: "main", text: goal, after: [0, 1], ...final },
        ]),
        state,
        minute,
      ],
    );
  const composer = page.locator(".composer textarea");
  const say = async (text) => {
    await composer.fill(text);
    await click("Send");
  };
  // Your own bubble stays dark in the light theme, so its text has to be light.
  const readable = async (bubble) =>
    assert.equal(
      await bubble.evaluate((el) => {
        const root = document.documentElement;
        const before = root.dataset.appearance;
        root.dataset.appearance = "light";
        const { color } = getComputedStyle(el);
        root.dataset.appearance = before;
        return color;
      }),
      "rgb(255, 255, 255)",
    );
  const turn = (id) => page.locator("#turn-" + id);
  // Following the newest item takes a frame, so give it a moment.
  const visible = async (locator, what) => {
    for (let i = 0; i < 20; i++) {
      const [box, pane] = await Promise.all([
        locator.boundingBox(),
        page.locator(".direct article").boundingBox(),
      ]);
      if (
        box &&
        box.y >= pane.y &&
        box.y + box.height <= pane.y + pane.height + 1
      )
        return;
      await page.waitForTimeout(100);
    }
    assert.fail(what + " is off screen");
  };
  try {
    await conversations(db, ids);
    await mockComputer(page);
    const [draft, check] = [
      await seed(
        db,
        quill,
        "Draft the launch announcement.",
        "Draft ready. It opens with the shorter checkout.",
        20,
      ),
      await seed(
        db,
        patch,
        "Check the checkout page on a phone.",
        "The page works on both phones I tried.",
        21,
      ),
    ];
    const goal =
      "Have Quill Writer draft the launch announcement and Patch Engineer check the checkout page on a phone.";
    const parent = await seed(
      db,
      "main",
      goal,
      "The announcement draft is ready and the checkout works on both phones. Nothing is published yet.",
      20,
    );
    await plan(
      parent,
      goal,
      [
        [quill, "Draft the launch announcement.", draft],
        [patch, "Check the checkout page on a phone.", check],
      ],
      "done",
      20,
      { run: parent },
    );
    await page.setViewportSize({ width: 1440, height: 994 });
    await page.reload();

    // A finished plan is one line above its answer. Its parts open the bot that
    // did the work, and one step returns to the same request.
    const note = turn(parent).locator(".team-note");
    await note
      .getByText("Worked with Quill Writer and Patch Engineer · 2 of 2 done")
      .waitFor();
    assert.equal(await note.evaluate((el) => el.open), false);
    await shot("team-done");
    await note.locator("summary").click();
    await shot("team-open");
    await note.getByRole("button", { name: "Patch Engineer · Done" }).click();
    await page.getByLabel("Message Patch Engineer").waitFor();
    await turn(check).waitFor();
    await click("Back to where you were");
    await page.getByLabel("Message Chief of Staff").waitFor();
    await visible(turn(parent).locator(".reply"), "The parent answer");
    await page.locator(".team-progress > summary").click();
    await page
      .locator(".team-progress")
      .getByRole("button", { name: "Summary · Done" })
      .waitFor();

    // One part failing is not "working". The chat says who, and offers a way on.
    const part = await seed(db, quill, "Write release notes.", "Written.", 30);
    const failed = await seed(db, patch, "Confirm the build.", "", 31, "error");
    await emit(db, failed, "error", "The local model stopped.");
    const second =
      "Have Quill Writer write release notes and Patch Engineer confirm the build.";
    const stalled = await seed(db, "main", second, "", 30, "coordinating");
    await emit(
      db,
      stalled,
      "delegating",
      "Working with Quill Writer and Patch Engineer",
    );
    await plan(
      stalled,
      second,
      [
        [quill, "Write release notes.", part],
        [patch, "Confirm the build.", failed],
      ],
      "active",
      30,
      { parent: stalled },
    );
    const stuck = turn(stalled).locator(".team-note");
    await stuck
      .getByText("Patch Engineer couldn’t finish · 1 of 2 done")
      .waitFor();
    assert.equal(await stuck.evaluate((el) => el.open), true);
    assert.equal(await page.locator(".progress").count(), 0);
    await page.locator('header .face [data-signal="review"]').waitFor();
    await page
      .locator(".roster .row", { hasText: "Chief of Staff" })
      .or(
        page.locator(".roster", { hasText: "Patch Engineer couldn’t finish" }),
      )
      .first()
      .waitFor();
    await visible(stuck, "The stalled plan");
    await shot("team-partial");
    // Ask for the retry without starting a model.
    const asked = [];
    await page.route("**/automation?*", async (route) => {
      const body = route.request().postDataJSON();
      if (body.op !== "retryTeam") return route.fallback();
      asked.push(body);
      await route.fulfill({
        status: 409,
        json: { error: "This plan changed. Check it again." },
      });
    });
    await stuck.getByRole("button", { name: "Try again" }).click();
    await stuck.getByText("This plan changed. Check it again.").waitFor();
    assert.deepEqual(asked, [{ op: "retryTeam", id: stalled, run: failed }]);
    await page.unroute("**/automation?*");
    await stuck.getByRole("button", { name: "Pause team" }).click();
    await stuck.getByRole("button", { name: "Resume team" }).waitFor();
    await stuck.getByRole("button", { name: "Stop team" }).click();
    await stuck.getByText("Team stopped · 1 of 2 done").waitFor();
    assert.equal(await stuck.evaluate((el) => el.open), false);
    await page.locator("header .face .signal").waitFor({ state: "detached" });

    // Schedules read the same on the card, on the receipt and in Activity.
    await say("Every weekday at 8 am, summarize the launch notes");
    const card = page.locator(".action-card");
    await card.getByText(/Weekdays at 8:00/).waitFor();
    await visible(card, "The schedule card");
    await shot("schedule-card");
    await click("Confirm schedule");
    const receipts = page.locator(".schedule-receipt");
    const receipt = receipts.last();
    await receipt.getByText(/Scheduled · Weekdays at 8:00/).waitFor();
    await page
      .locator(".schedule-line", { hasText: "Weekdays at 8:00" })
      .waitFor();
    await visible(receipt, "The schedule receipt");
    await shot("schedule-done");
    await click("Library");
    await receipt.getByRole("button", { name: "View in Activity" }).click();
    await page.locator(".schedule-line").waitFor();
    await say("Move that to nine except Fridays");
    await card.getByText(/→ Mon, Tue, Wed, Thu at 9:00/).waitFor();
    await visible(card, "The change to confirm");
    await shot("schedule-move");
    await click("Confirm move");
    await receipt.getByText(/moved to Mon, Tue, Wed, Thu at 9:00/).waitFor();
    await shot("schedule-moved");
    await click("Undo schedule change");
    await receipt.getByText("Schedule change undone").waitFor();
    await page
      .locator(".schedule-line", { hasText: "Weekdays at 8:00" })
      .waitFor();
    await say("Skip that routine");
    await click("Confirm skip");
    await receipt.getByText(/summarize the launch notes skips /).waitFor();
    await say("Pause routine summarize the launch notes");
    await click("Confirm pause");
    await receipt.getByText(/summarize the launch notes paused/).waitFor();
    // Turning it on from Activity is not a chat request and leaves no note.
    const kept = [
      /^Scheduled · Weekdays at 8:00/,
      /^Schedule change undone$/,
      /^summarize the launch notes skips \w{3}, /,
      /^summarize the launch notes paused$/,
    ];
    const history = async () => {
      await receipts.nth(kept.length - 1).waitFor();
      const lines = await receipts.locator("small").allInnerTexts();
      assert.equal(lines.length, kept.length, lines.join(" | "));
      kept.forEach((line, i) => assert.match(lines[i], line));
    };
    await page.getByRole("switch", { name: /summarize the launch/ }).click();
    await page.waitForTimeout(500);
    await history();
    // The notes belong to the chat. They never reach a model, a preview of
    // unread work or the request they were made beside.
    const rows = (
      await db.query(
        "SELECT restricted,seen_status,model FROM runs WHERE conversation='main' AND status='schedule'",
      )
    ).rows;
    assert.deepEqual(
      rows,
      kept.map(() => ({
        restricted: true,
        seen_status: "schedule",
        model: null,
      })),
    );
    await page.reload();
    await history();
    assert.equal(
      await page.getByRole("button", { name: "Undo schedule change" }).count(),
      0,
    );
    await visible(receipt, "The newest receipt after reopening");
    await shot("schedule-history");

    // A denied note leaves nothing behind. An allowed one links to the Library.
    const notes = async () =>
      (
        await db.query(
          "SELECT count(*)::int AS n FROM runs WHERE conversation='main' AND status='saved'",
        )
      ).rows[0].n;
    await say("/save The launch is on Friday");
    await click("Deny");
    await page.getByText("Note discarded", { exact: true }).waitFor();
    assert.equal(await notes(), 0);
    await history();
    await say("/save The launch is on Friday");
    await click("Allow once");
    await page.getByText("Saved to Library", { exact: true }).waitFor();
    assert.equal(await notes(), 1);
    await shot("saved");
    await click("Open Library");
    await page
      .locator(".details")
      .getByRole("button", { name: /The launch is on Friday/ })
      .waitFor();

    // A reply that failed in a closed chat says so on its row. Opening the chat
    // shows the failure, so the row goes back to normal and stays that way.
    const iris = page.locator('.row[title="Iris Inbox"]');
    const broken = await seed(db, ids[2], "Sort my mail", "", 60, "error");
    await emit(db, broken, "error", "The local model stopped.");
    await iris.getByText("Couldn’t reply", { exact: true }).waitFor();
    await iris.locator('[data-mood="stuck"]').waitFor();
    // Nobody has to do anything about this one, so it doesn't ask for them.
    assert.equal(await iris.locator(".signal").count(), 0);
    await shot("failed-row");
    await iris.click();
    await turn(broken).getByText("The local model stopped.").waitFor();
    await page.locator(".chief").click();
    await turn(parent).waitFor();
    await page.waitForTimeout(4500);
    assert.equal(await iris.getByText("Couldn’t reply").count(), 0);
    // A later reply doesn't hide a failure nobody has seen. Opening the chat
    // does, and then the row is about the later reply.
    const again = await seed(db, ids[3], "Find flights", "", 60, "interrupted");
    await emit(db, again, "interrupted", "Posse restarted.");
    const juno = page.locator('.row[title="Juno Travel"]');
    await juno.getByText("Reply interrupted", { exact: true }).waitFor();
    await seed(db, ids[3], "Find flights again", "Two are direct.", 61);
    await juno.getByText("Earlier reply failed", { exact: true }).waitFor();
    assert.equal(await juno.getByText("Two are direct.").count(), 0);
    await juno.click();
    await turn(again).getByText("Posse restarted.").waitFor();
    await page.locator(".chief").click();
    await turn(parent).waitFor();
    await juno.getByText("Two are direct.").waitFor();
    assert.equal(await juno.getByText("Earlier reply failed").count(), 0);

    // A side question keeps its context apart from its own turns.
    const side = randomUUID();
    await db.query(
      "INSERT INTO side_threads(id,conversation,anchor,name,context_ids) VALUES($1,'main',$2,$3,ARRAY[$2]::uuid[])",
      [side, parent, "Which phones did Patch try?"],
    );
    const question = await seed(
      db,
      "main",
      "Which phones did Patch try?",
      "Patch’s reply says two phones but does not name them.",
      40,
    );
    await db.query("UPDATE runs SET side_id=$2 WHERE id=$1", [question, side]);
    // A side question that failed says why, in the same words as a chat.
    const unanswered = await seed(
      db,
      "main",
      "And which system?",
      "",
      41,
      "error",
    );
    await db.query("UPDATE runs SET side_id=$2,reason='time' WHERE id=$1", [
      unanswered,
      side,
    ]);
    await emit(db, unanswered, "error", "This took too long.");
    await click("Activity");
    await click("Library");
    await page
      .locator(".details")
      .getByRole("button", { name: "Which phones did Patch try?" })
      .click();
    const aside = page.locator(".side-chat");
    await aside.locator(".side-turn").nth(2).waitFor();
    await aside.getByText("This took too long.").waitFor();
    assert.deepEqual(
      await aside
        .locator(".side-turn")
        .evaluateAll((rows) => rows.map((r) => r.dataset.context)),
      ["true", "false", "false"],
    );
    await aside.getByText("From your chat").waitFor();
    await readable(aside.locator(".mine").first());
    await shot("side-chat");
    await aside.getByRole("button", { name: "Back" }).click();
    await click("New side chat");
    await shot("side-new");
    await aside.getByRole("button", { name: "Back" }).click();
    assert.equal(await turn(question).count(), 0);

    // Groups name a failed answer without calling the round finished.
    const room = await (
      await request("/rooms", {
        op: "create",
        name: "Launch review",
        members: [
          { id: "main", role: "Lead" },
          { id: quill, role: "Copy" },
          { id: patch, role: "" },
        ],
      })
    ).json();
    const round = randomUUID();
    await db.query(
      "INSERT INTO rounds(id,room,question,summary) VALUES($1,$2,'Is the page ready to announce?',false)",
      [round, room.id],
    );
    for (const [bot, name, text, status] of [
      ["main", "Chief of Staff", "Yes, once you approve the copy.", "done"],
      [quill, "Quill Writer", "The copy is ready.", "done"],
      [patch, "Patch Engineer", "", "error"],
    ]) {
      const id = await seed(db, bot, "Is the page ready?", text, 50, status);
      await db.query(
        "UPDATE runs SET round_id=$2,speaker=$3,restricted=true,engine='codex',reason=$4 WHERE id=$1",
        [id, round, name, status === "error" ? "limit" : null],
      );
      if (status === "error")
        await emit(db, id, "error", "Patch’s plan has reached its limit.");
    }
    await page.locator(".room-row", { hasText: "Launch review" }).click();
    const refused = page.locator(".answer", { hasText: "Patch Engineer" });
    await refused.getByText("Reached a limit", { exact: true }).waitFor();
    await refused.getByText("Patch’s plan has reached its limit.").waitFor();
    await readable(page.locator(".discussion .mine").first());
    await shot("room");
    const portrait = await page
      .locator(".room-details .entry .face")
      .first()
      .boundingBox();
    assert(portrait.width < 40, "Portraits stay beside their names");

    // The same surfaces fit a phone. A reload opens the last chat again.
    await page.locator(".chief").click();
    await turn(stalled).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await turn(stalled).locator(".team-note > summary").click();
    await shot("phone");
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
  } catch (e) {
    await shot("failed");
    throw e;
  } finally {
    await db.end().catch(() => {});
  }
  assert.deepEqual(errors, []);
  console.log(
    "Team, partial failure, schedule receipts, denial, saved note, side chat and group states passed",
  );
}
