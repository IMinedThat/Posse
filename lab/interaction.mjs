// How the window behaves around a chat: opening it again after a restart, its
// status while history loads, the line being read, search inside long replies,
// quotes, Escape and narrow windows. Everything here is made up, no port is
// used and no window shows. ONLY=restart,find runs some of the parts.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { bot, openPage, workspace } from "./mac-page.mjs";

const long = "Researcher for the northern harbor files";
const bots = [
  bot("main", "AI Chief"),
  bot("scout", "Scout"),
  bot("aria", "Aria"),
  bot("bruno", "Bruno"),
  bot("long", long, { remote_model: "gpt-6.2-sol-extended-preview" }),
];
let seq = 10;
const run = (id, prompt, parts, end = "done") => [
  {
    seq: ++seq,
    kind: "user",
    run: id,
    value: prompt,
    created: "2026-12-25T09:00:00Z",
  },
  ...parts.map((value) => ({ seq: ++seq, kind: "text", run: id, value })),
  ...(end ? [{ seq: ++seq, kind: end, run: id, value: "" }] : []),
];
const history = (id, count) =>
  Array.from({ length: count }, (_, i) =>
    run(
      id + i,
      `Question ${i} for ${id}`,
      [0, 1, 2, 3].map(
        (k) =>
          `Part ${k} of answer ${i}. ${"Some words to read here. ".repeat(18)}\n\n`,
      ),
      i % 2 ? "done" : "cancelled",
    ),
  ).flat();
const filler = (n) =>
  Array.from(
    { length: n },
    (_, i) => `Line ${i} is about something else entirely.`,
  ).join("\n\n");
const words = "copper lantern";
const events = () => ({
  main: history("m", 3),
  aria: history("a", 80),
  bruno: history("b", 3),
  long: run("l0", "Hello", ["## Result\n\nAll **good** with `code`."]),
  scout: [
    ...history("s", 6),
    ...run("find1", "Tell me about lamps", [
      `The first copper lantern stands here.\n\n${filler(60)}\n\nThen a **copper** lantern in two weights.\n\n${filler(60)}\n\nThe last Copper Lantern is near the end.`,
    ]),
    ...run("other", "Something else", [filler(30)]),
    ...run("find2", "And later", [`${filler(40)}\n\nOne more copper lantern.`]),
  ],
});
const task = (id, prompt, reply) => ({
  id,
  status: "done",
  conversation: "scout",
  name: "Scout",
  avatar: 25,
  source: "Chat",
  prompt,
  reply,
  changed: "2026-12-25T09:00:00Z",
  stamp: "1",
  unread: false,
  pinned: false,
});
// History comes in batches with time in between, as from a real controller.
function slowly() {
  const answer = window.fetch;
  if (!window.mock) return;
  window.pace = { size: 197, wait: 100 };
  window.fetch = async (...asked) => {
    const reply = await answer(...asked);
    if (!String(asked[0]).includes("/events")) return reply;
    const reader = reply.body.getReader();
    const out = new TextEncoder(),
      read = new TextDecoder();
    return new Response(
      new ReadableStream({
        async start(to) {
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) return to.close();
              const rows = read.decode(value).split("\n\n").filter(Boolean);
              for (let i = 0; i < rows.length; i += window.pace.size) {
                if (rows.length > 3)
                  await new Promise((r) => setTimeout(r, window.pace.wait));
                to.enqueue(
                  out.encode(
                    rows.slice(i, i + window.pace.size).join("\n\n") + "\n\n",
                  ),
                );
              }
            }
          } catch (e) {
            try {
              to.error(e);
            } catch {}
          }
        },
      }),
      { headers: reply.headers },
    );
  };
  // Every status that was on screen, even for one frame.
  window.seen = [];
  const look = () => {
    const now = [
      document.querySelector('.composer [aria-label="Stop"]') && "Stop",
      ...[
        ...document.querySelectorAll(
          "header .model[data-offline], .turn [role=status], .row small",
        ),
      ]
        .map((e) => e.textContent)
        .filter((t) => /Reconnect|Thinking|Writing|last seen/.test(t)),
    ].filter(Boolean);
    if (now.length && window.seen.at(-1) !== now.join("|"))
      window.seen.push(now.join("|"));
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}
function rooms() {
  const answer = window.fetch;
  if (!window.mock) return;
  window.fetch = async (url, init) => {
    const body = String(url).includes("/rooms") && JSON.parse(init.body);
    if (body?.op === "list")
      await new Promise((r) => setTimeout(r, window.roomWait ?? 300));
    return body?.op === "read"
      ? new Response(
          JSON.stringify([
            { id: "q1", question: "Who?", summary: false, answers: [] },
          ]),
        )
      : answer(url, init);
  };
}
const browser = await chromium.launch();
async function open(options = {}, more = {}) {
  const page = await openPage(
    browser,
    workspace(bots, { events: events(), ...more }),
    options,
  );
  await page.locator(".composer textarea").waitFor();
  return page;
}
const go = async (page, name) => {
  await page.locator(`.row[data-bot-name="${name}"]`).click();
  await page.locator(".turn").last().waitFor();
};
const shownBot = (page) => page.locator(".direct .chat-name b").innerText();
const pane = (page) => page.locator(".direct article");
// The text under the header and where it is.
const line = (page) =>
  page.evaluate(() => {
    const pane = document.querySelector(".direct article");
    const { left, top } = pane.getBoundingClientRect();
    const at = document.caretRangeFromPoint(left + 60, top + 200);
    const box = at.startContainer.parentElement;
    return {
      text: box.closest(".turn")?.id + ":" + box.textContent.slice(0, 40),
      top: box.getBoundingClientRect().top,
    };
  });
const same = (a, b, what, off = 1.5) => {
  assert.equal(b.text, a.text, what);
  assert(Math.abs(b.top - a.top) <= off, `${what}: ${a.top} → ${b.top}`);
};
const atEnd = (page) =>
  pane(page).evaluate((a) => a.scrollHeight - a.scrollTop - a.clientHeight < 3);
const push = (page, id, rows) =>
  page.evaluate(([id, rows]) => window.mock.push(id, rows), [id, rows]);
// What a new window starts with: nothing of the tab, all of the disk.
const restart = async (page) => {
  await page.waitForTimeout(350);
  await page.evaluate(() => sessionStorage.removeItem("anybot.open"));
  await page.reload();
  await page.locator(".turn").last().waitFor();
};

const parts = {
  // A schedule the bot offers shows its card, also when the whole answer is
  // there before the chat was ever seen as busy. Twice, as the first message in
  // a chat is a case of its own.
  async offers() {
    const page = await open(
      {
        before: () => {
          const answer = window.fetch;
          if (!window.mock) return;
          window.fetch = async (url, init) =>
            window.offer &&
            String(url).includes("/routines") &&
            JSON.parse(init.body).op === "pending"
              ? new Response(JSON.stringify({ draft: window.offer }))
              : answer(url, init);
        },
      },
      { events: {} },
    );
    await page.locator('.row[data-bot-name="Bruno"]').click();
    await page.waitForTimeout(400);
    for (const time of ["20:30", "21:15"]) {
      assert.equal(await page.locator(".action-card").count(), 0);
      await page.evaluate((time) => {
        window.offer = {
          id: "draft-" + time,
          prompt: "take your vitamins",
          reminder: true,
          days: [0, 1, 2, 3, 4, 5, 6],
          time,
          wall: "2027-01-05T" + time,
          zone: "UTC",
        };
      }, time);
      await push(page, "bruno", run("offer" + time, "Nudge me", ["Confirm."]));
      await page.locator(".action-card").getByText("vitamins").waitFor();
      await page.evaluate(() => (window.offer = undefined));
      await push(page, "bruno", run("after" + time, "Not now", ["Fine."]));
      await page.locator(".action-card").waitFor({ state: "detached" });
    }
    return page;
  },
  // The open chat says in words how a reply ended. Its face, in the list and in
  // the header, tells a failure from an interruption and ignores a stop.
  async endings() {
    const page = await open();
    const moods = async (name) => [
      await page
        .locator(`.row[data-bot-name="${name}"] .face`)
        .getAttribute("data-mood"),
      await page.locator(".direct .chat-name .face").getAttribute("data-mood"),
    ];
    for (const [end, mood] of [
      ["error", "stuck"],
      ["interrupted", "interrupted"],
      ["cancelled", null],
      ["done", null],
    ]) {
      await go(page, "Bruno");
      await push(page, "bruno", run("end-" + end, "Go on", ["Part"], end));
      await page.locator("#turn-end-" + end).waitFor();
      await page.waitForTimeout(300);
      assert.deepEqual(await moods("Bruno"), [mood, mood], end);
      // It is the same after a look at another chat.
      await go(page, "Aria");
      await go(page, "Bruno");
      await page.waitForTimeout(300);
      assert.deepEqual(await moods("Bruno"), [mood, mood], end + " again");
    }
    return page;
  },
  async status() {
    const page = await open({ before: slowly });
    await page.waitForTimeout(500);
    await page.evaluate(() => (window.seen = []));
    // 480 rows, so two batches end in the middle of a reply.
    await go(page, "Aria");
    await page.getByText("Part 3 of answer 79.").waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual(await page.evaluate(() => window.seen), []);
    // A reply that is going shows Stop, and still does after a look elsewhere.
    await push(page, "aria", run("live", "Go on", ["Working on it"], ""));
    const stop = page.locator('.composer [aria-label="Stop"]');
    await stop.waitFor();
    await page.evaluate(() => {
      window.mock.counts.activeRuns = { aria: "live" };
      window.mock.counts.current = { aria: "running" };
      window.mock.counts.working = 1;
    });
    await go(page, "Bruno");
    assert.equal(await stop.count(), 0);
    await page.waitForTimeout(3300);
    await go(page, "Aria");
    await stop.waitFor();
    // It is cancelled while another chat is open.
    await go(page, "Bruno");
    await page.evaluate(() => {
      window.pace.wait = 700;
      window.mock.counts.activeRuns = {};
      window.mock.counts.current = {};
      window.mock.counts.working = 0;
    });
    await push(page, "aria", [
      { seq: ++seq, kind: "cancelled", run: "live", value: "" },
    ]);
    await page.waitForTimeout(3300);
    await page.evaluate(() => (window.seen = []));
    await go(page, "Aria");
    await page.waitForTimeout(1200);
    assert.deepEqual(await page.evaluate(() => window.seen), []);
    // A connection that is really lost says so.
    await page.evaluate(() => {
      window.mock.down = true;
      for (const all of window.mock.streams.values()) all.clear();
    });
    await go(page, "Bruno");
    await page.locator("header .model[data-offline]").waitFor();
    await page.evaluate(() => (window.mock.down = false));
    await page
      .locator("header .model[data-offline]")
      .waitFor({ state: "detached", timeout: 15000 });
    return page;
  },
  async restart() {
    const page = await open({ before: slowly });
    await go(page, "Aria");
    await page.getByText("Part 3 of answer 79.").waitFor();
    await pane(page).hover();
    await page.mouse.wheel(0, -2600);
    await page.waitForTimeout(400);
    await page.locator(".composer textarea").fill("Unsent words");
    const before = await line(page);
    assert(!(await atEnd(page)));
    await restart(page);
    await page.waitForTimeout(900);
    assert.equal(await shownBot(page), "Aria");
    same(before, await line(page), "after a restart");
    assert.equal(
      await page.locator(".composer textarea").inputValue(),
      "Unsent words",
    );
    // Only ids and numbers are kept for this.
    const kept = await page.evaluate(() =>
      Object.entries(localStorage)
        .filter(([k]) => /^anybot\.(open|place)/.test(k))
        .map(([, v]) => v)
        .join(),
    );
    assert.match(kept, /aria/);
    assert.doesNotMatch(kept, /answer|words|Question/);
    // The message is gone: the chat opens at its end and can be scrolled.
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => /place.*aria/.test(k));
      const place = JSON.parse(localStorage[key]);
      localStorage[key] = JSON.stringify({ ...place, turn: "turn-gone" });
    });
    await page.reload();
    await page.getByText("Part 3 of answer 79.").waitFor();
    await page.waitForTimeout(2300);
    assert(await atEnd(page), "falls back to the end");
    assert.equal(await page.getByLabel(/latest/i).count(), 0);
    // At the end it stays at the end.
    await restart(page);
    await page.waitForTimeout(900);
    assert(await atEnd(page), "stays at the end");
    // Broken values and a bot that is gone open the first one.
    for (const value of ["{", '{"bot":"gone"}', '{"room":"gone"}', "null"]) {
      await page.evaluate((v) => {
        sessionStorage.removeItem("anybot.open");
        localStorage.setItem("anybot.open", v);
      }, value);
      await page.reload();
      await page.locator(".turn").last().waitFor();
      await page.waitForTimeout(300);
      assert.equal(await shownBot(page), "AI Chief", value);
    }
    return page;
  },
  async group() {
    const page = await open(
      { before: rooms },
      {
        rooms: [
          {
            id: "r1",
            name: "Planning",
            members: [
              { id: "scout", role: "" },
              { id: "aria", role: "" },
            ],
            active: [],
          },
        ],
      },
    );
    await page
      .getByRole("button", { name: /^Planning/ })
      .first()
      .click();
    await page.locator(".discussion").waitFor();
    await page.evaluate(() => {
      sessionStorage.removeItem("anybot.open");
      window.mock.calls.length = 0;
    });
    await page.reload();
    // Until the group is known, no other chat flashes by or counts as read.
    await page.locator('.empty-roster[aria-busy="true"]').waitFor();
    assert.equal(await page.locator(".direct").count(), 0);
    await page.locator(".discussion").waitFor();
    assert.equal(
      await page.evaluate(
        () =>
          window.mock.calls.filter(
            (c) => c.path === "/tasks" && /seen|read/.test(c.body.op),
          ).length,
      ),
      0,
    );
    await go(page, "Scout");
    await restart(page);
    assert.equal(await shownBot(page), "Scout");
    return page;
  },
  async anchor() {
    const page = await open();
    await go(page, "Aria");
    await push(
      page,
      "aria",
      run("live", "A long one", ["# Start\n\n" + filler(30)], ""),
    );
    await page.waitForTimeout(300);
    assert(await atEnd(page), "follows the reply");
    const more = async (n) => {
      for (let i = 0; i < n; i++) {
        await push(page, "aria", [
          {
            seq: ++seq,
            kind: "text",
            run: "live",
            value: `\n\nMore **words ${i}**.\n\n| a | b |\n|--|--|\n| ${i} | 2 |`,
          },
        ]);
        await page.waitForTimeout(25);
      }
    };
    await more(8);
    await page.waitForTimeout(100);
    assert(await atEnd(page), "keeps following");
    await pane(page).hover();
    for (const [what, by] of [
      ["just above the end", -160],
      ["inside the reply", -500],
      ["in earlier messages", -5000],
      ["further down again", 700],
    ]) {
      await page.mouse.wheel(0, by);
      await more(3);
      await page.waitForTimeout(150);
      const before = await line(page);
      await more(12);
      same(before, await line(page), what);
    }
    // The window changes its width, and the reply ends.
    const before = await line(page);
    await push(page, "aria", [
      { seq: ++seq, kind: "done", run: "live", value: "" },
    ]);
    await page.waitForTimeout(400);
    same(before, await line(page), "when the reply ends");
    // Earlier messages load above the line.
    await pane(page).evaluate((a) => (a.scrollTop = 500));
    await page.waitForTimeout(500);
    const top = await line(page);
    await push(page, "aria", run("next", "One more", [filler(10)]));
    await page.waitForTimeout(400);
    same(top, await line(page), "with earlier messages above");
    await page.getByLabel(/latest/i).click();
    await page.waitForTimeout(200);
    assert(await atEnd(page), "goes to the end when asked");
    return page;
  },
  async find() {
    const { scout } = events();
    const reply = scout.find((r) => r.run === "find1" && r.kind === "text");
    const page = await open(
      { before: undefined },
      { tasks: [task("find1", "Tell me about lamps", reply.value)] },
    );
    const bar = page.locator(".find-bar");
    const look = async () => {
      const box = page.getByLabel("Search bots");
      if (!(await box.isVisible()))
        await page.getByRole("button", { name: "Find a bot" }).click();
      await box.fill("  Copper   lantern ");
      await box.press("Enter");
      await page.locator(".task-open").first().click();
      await bar.waitFor();
    };
    await look();
    // The words that are marked, and whether they can be seen.
    const marked = async () => {
      await page.waitForTimeout(250);
      return page.evaluate(() => {
        const [now] = CSS.highlights.get("posse-found-now");
        const words = now.getBoundingClientRect();
        const pane = document.querySelector(".direct article");
        const box = pane.getBoundingClientRect();
        return {
          text: now.toString().toLowerCase(),
          turn: now.startContainer.parentElement.closest(".turn").id,
          around: now.startContainer.parentElement.closest("p").textContent,
          visible: words.top > box.top + 60 && words.bottom < box.bottom,
          others: CSS.highlights.get("posse-found").size,
          status: document.querySelector(".find-bar [role=status]").textContent,
        };
      });
    };
    const expected = [
      ["turn-find1", /^The first/, "1 of 3"],
      ["turn-find1", /two weights/, "2 of 3"],
      ["turn-find1", /near the end/, "3 of 3"],
      ["turn-find2", /One more/, "1 of 1"],
    ];
    const check = async (n, how) => {
      const m = await marked();
      const [turn, around, status] = expected[n];
      assert.equal(m.text, words, how);
      assert.equal(m.turn, turn, how);
      assert.match(m.around, around, how);
      assert(m.status.startsWith(status), how + " " + m.status);
      assert(m.visible, how + " can be seen");
    };
    await check(0, "opening a result");
    const next = page.getByRole("button", { name: "Next match" });
    const back = page.getByRole("button", { name: "Previous match" });
    await next.click();
    await check(1, "next");
    await next.click();
    await check(2, "near the end");
    await next.click();
    await check(3, "in a later message");
    await next.click();
    await check(0, "around");
    await back.click();
    await check(3, "back around");
    await back.click();
    await check(2, "the last one of an earlier message");
    await page.keyboard.press("Meta+Shift+g");
    await check(1, "⇧⌘G");
    await page.keyboard.press("Meta+g");
    await check(2, "⌘G");
    // Reading on is not pulled back by a new reply.
    await pane(page).hover();
    await page.mouse.wheel(0, -900);
    await page.waitForTimeout(200);
    const before = await line(page);
    await push(page, "scout", run("new", "Hi", ["Hello."]));
    await page.waitForTimeout(400);
    same(before, await line(page), "reading after a search");
    // Another open window gets Escape before the matches do.
    await page
      .getByRole("button", { name: "Marketplace", exact: true })
      .click();
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    assert.equal(await bar.count(), 1);
    await page.keyboard.press("Escape");
    await bar.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => CSS.highlights.size), 0);
    assert.equal(await shownBot(page), "Scout");
    // The end of the chat, and another chat, end the search.
    await look();
    await page.getByLabel(/latest/i).click();
    await bar.waitFor({ state: "detached" });
    await page.waitForTimeout(200);
    assert(await atEnd(page));
    await look();
    await go(page, "Bruno");
    assert.equal(await bar.count(), 0);
    return page;
  },
  async quotes() {
    const page = await open({
      // Only a secure page has its own, and this one has no real address.
      before: () =>
        (crypto.randomUUID ??= () => "00000000-0000-4000-8000-000000000001"),
    });
    await go(page, long);
    await page.locator(".turn").last().hover();
    await page
      .getByRole("button", { name: "Reply", exact: true })
      .last()
      .click();
    const quote = page.locator(".composer .quote span");
    assert.equal(await quote.innerText(), "Result · All good with code.");
    await page.locator(".composer textarea").fill("Thanks");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await page.waitForTimeout(300);
    const sent = await page.evaluate(
      () => window.mock.calls.find((c) => c.body.text)?.body.text,
    );
    assert.equal(
      sent,
      "> ## Result\n> \n> All **good** with `code`.\n\nThanks",
      "the bot gets the original",
    );
    await push(
      page,
      "long",
      run("l1", "> All **good** with `code`.\n\nThanks", ["Ok"]),
    );
    assert.equal(
      await page.locator(".sent-quote").last().innerText(),
      "All good with code.",
    );
    return page;
  },
  async escape() {
    const page = await open(
      {},
      {
        apps: {
          configured: true,
          personal: "Test",
          durable: true,
          accounts: [{ id: "work", app: "gmail", label: "Work", active: true }],
          grants: [
            {
              conversation: "main",
              account: "work",
              level: "ask",
              revision: "1",
            },
          ],
        },
      },
    );
    await page
      .getByRole("button", { name: "Marketplace", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: /^Connected apps/ }).click();
    await dialog.getByRole("button", { name: /^Gmail/ }).click();
    const access = dialog.getByLabel(/^Access for/);
    const question = dialog.getByRole("button", {
      name: "Allow without asking",
    });
    const manual = dialog.locator("details", { hasText: "Run an action" });
    const esc = async () => {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(80);
    };
    await manual.locator("summary").click();
    await access.selectOption("full");
    await question.waitFor();
    await question.focus();
    await esc();
    assert.equal(await question.count(), 0, "only the question closes");
    assert(await access.isVisible());
    assert.equal(
      await page.evaluate(() => document.activeElement === document.body),
      false,
      "focus isn’t lost",
    );
    assert.equal(
      await page.evaluate(
        () => window.mock.calls.filter((c) => c.body.op === "access").length,
      ),
      0,
      "nothing was allowed",
    );
    await dialog.getByRole("button", { name: "Remove…" }).click();
    const remove = dialog.getByRole("button", { name: "Remove from Posse" });
    await remove.waitFor();
    await esc();
    assert.equal(await remove.count(), 0);
    assert.equal(await manual.evaluate((d) => d.open), true);
    await esc();
    assert.equal(await manual.evaluate((d) => d.open), false, "then the fold");
    assert(await access.isVisible());
    await esc();
    assert.equal(await access.count(), 0, "then the page");
    assert(await dialog.isVisible());
    for (let i = 0; i < 3 && (await dialog.count()); i++) await esc();
    assert.equal(await dialog.count(), 0, "then Marketplace");
    return page;
  },
  async narrow() {
    for (const [width, dark] of [
      [734, true],
      [734, false],
      [660, true],
      [900, true],
      [390, true],
    ]) {
      const page = await open({ width, dark, still: true });
      if (width < 641)
        await page.getByRole("button", { name: "Bots", exact: true }).click();
      await go(page, long);
      const at = await page.evaluate(() => {
        const box = (e) => e.getBoundingClientRect();
        const header = document.querySelector(".direct header");
        const name = header.querySelector(".chat-name");
        const text = name.querySelector("b");
        const area = document.querySelector(".composer textarea");
        const chip = document.querySelector(".composer .model-chip");
        const send = document.querySelector(".composer").lastElementChild;
        return {
          over: document.documentElement.scrollWidth - innerWidth,
          name: [box(name).left, box(name).right],
          room: [box(header).left, box(header).right],
          cut: text.scrollWidth - text.clientWidth,
          others: [...header.querySelectorAll("button:not(.chat-name)")]
            .map(box)
            .filter((b) => b.width)
            .map((b) => [b.left, b.right]),
          lines: Math.floor(
            (area.clientHeight -
              parseFloat(getComputedStyle(area).paddingTop) * 2) /
              20,
          ),
          chip: chip && box(chip).width ? [box(chip).left, box(chip).right] : 0,
          area: box(area).right,
          send: box(send).left,
        };
      });
      const what = JSON.stringify({ width, ...at });
      assert(at.over <= 0, what);
      assert(at.name[0] >= at.room[0] && at.name[1] <= at.room[1], what);
      for (const [left, right] of at.others)
        assert(right <= at.name[0] + 1 || left >= at.name[1] - 1, what);
      if (width === 734 || width === 900) assert(at.cut <= 0, what);
      assert.equal(at.lines, 1, what);
      if (at.chip) {
        assert(at.chip[0] >= at.area - 1 && at.chip[1] <= at.send + 1, what);
        await page.locator(".model-chip").click();
        const menu = page.locator(".model-popover");
        await menu.waitFor();
        const { x, y, width: w, height: h } = await menu.boundingBox();
        assert(x >= 0 && y >= 0 && x + w <= width && y + h <= 800, what);
        await page.keyboard.press("Escape");
        await menu.waitFor({ state: "hidden" });
        assert.equal(await shownBot(page), long);
      }
      // Tab reaches the header, and each stop there can be seen.
      await page.locator(".direct .chat-name").focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      const ring = await page.evaluate(() => {
        const e = document.activeElement;
        const { outlineStyle, outlineWidth } = getComputedStyle(e);
        return [e.className, outlineStyle, outlineWidth];
      });
      assert.deepEqual(ring, ["chat-name", "solid", "2px"]);
      assert.deepEqual(page.problems, []);
      await page.context().close();
    }
  },
};
const only = process.env.ONLY?.split(",") ?? Object.keys(parts);
// Each part has its own page, so they run beside each other.
const results = await Promise.allSettled(
  only.map(async (name) => {
    const page = await parts[name]();
    if (page) assert.deepEqual(page.problems, [], name);
  }),
);
await browser.close();
let failed = false;
for (const [i, r] of results.entries()) {
  if (r.status === "rejected") failed = true;
  console.log(
    r.status === "rejected"
      ? `✗ ${only[i]}\n${r.reason.stack}`
      : `✓ ${only[i]}`,
  );
}
process.exitCode = failed ? 1 : 0;
