import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "pg";

// Fictional roster and conversation shared by the design, comparison and flow
// checks. Rows go into the disposable test database only.
export const names = [
  "Atlas Research",
  "Penny Finance",
  "Iris Inbox",
  "Juno Travel",
  "Quill Writer",
  "Sage Analyst",
  "Lex Legal",
  "Patch Engineer",
  "Shell Ops",
  "Lens Video",
  "Echo Meetings",
];
export const exchanges = [
  [
    "What needs my attention this morning?",
    "Good morning. Three things moved overnight. The investor update is ready for review, the pricing test finished, and your 2 PM meeting moved to Thursday.",
  ],
  [
    "Can you give me the highlights from the pricing test?",
    "The shorter checkout performed best.\n\n**What changed**\n\n- More people completed the first step.\n- The biggest improvement came from returning customers.\n- Support requests stayed about the same.\n\nI’d keep the new checkout for another week before making it permanent.",
  ],
  [
    "Great. Have the team prepare the launch notes and check the new page.",
    "Quill has the draft. Patch is reviewing the checkout on desktop and mobile.",
  ],
  [
    "Leave the final approval with me.",
    "Both are ready. Quill finished the announcement and Patch opened a pull request for the mobile fix. I’ll hold the announcement until you’ve reviewed it.",
  ],
];
const previews = [
  "Competitor comparison is ready",
  "The monthly budget looks good",
  "Three messages need a reply",
  "I found two direct flights",
  "The announcement is ready",
  "Churn is down this week",
  "I marked two clauses for review",
  "The mobile fix is ready",
  "All systems are healthy",
  "The first cut is ready",
  "I saved the meeting notes",
];

export async function database(path) {
  assert.match(path, /^\.lab\/test-[a-f0-9-]+\/$/);
  const db = new Client({
    host: "127.0.0.1",
    port: process.env.NATIVE_SMOKE === "1" ? 55448 : 55443,
    database: "postgres",
    user: "postgres",
    password: readFileSync(path + "password", "utf8"),
  });
  await db.connect();
  return db;
}

// Minutes count from 9 AM today, so labels stay the same for a whole day.
export async function seed(
  db,
  conversation,
  prompt,
  answer,
  minutes,
  status = "done",
) {
  const run = randomUUID();
  await db.query(
    // Approvals expire after five minutes, whatever time the test runs.
    "INSERT INTO runs(id,conversation,prompt,status,created) SELECT $1,$2,$3,$5,CASE WHEN $5='review' THEN greatest(at,now()) ELSE at END FROM (SELECT date_trunc('day',now())+interval '9 hours' + $4 * interval '1 minute' AS at) seeded",
    [run, conversation, prompt, minutes, status],
  );
  await emit(db, run, "user", prompt);
  if (answer) await emit(db, run, "text", answer);
  if (status === "done") await emit(db, run, "done", "");
  return run;
}
export async function emit(db, run, kind, value = "") {
  await db.query("INSERT INTO events(run,kind,value) VALUES($1,$2,$3)", [
    run,
    kind,
    value,
  ]);
}
// Finish or change a seeded run the way the worker would.
export async function settle(db, run, status, kind = status, value = "") {
  await db.query("UPDATE runs SET status=$2,changed=now() WHERE id=$1", [
    run,
    status,
  ]);
  await emit(db, run, kind, value);
}

export async function roster(request) {
  const ids = [];
  for (const [i, name] of names.entries()) {
    const response = await request("/bots", {
      op: "create",
      name,
      category: ["Planning", "Editorial", "Engineering", "Studio"][
        i < 4 ? 0 : i < 7 ? 1 : i < 9 ? 2 : 3
      ],
      engine: "codex",
      avatar: [1, 8, 2, 7, 10, 9, 12, 11, 11, 1, 2][i],
    });
    assert.equal(response.status, 201);
    ids.push((await response.json()).id);
  }
  return ids;
}
export async function conversations(db, ids) {
  for (const [i, [q, a]] of exchanges.entries())
    await seed(db, "main", q, a, i);
  for (const [i, id] of ids.entries())
    await seed(db, id, "Anything new?", previews[i], i);
}
export async function schedules(request, extra = []) {
  for (const [i, name] of [
    "Morning brief",
    "Launch standup",
    "Investor update review",
    "Evening recap",
    ...extra,
  ].entries()) {
    const result = await request("/routines?conversation=main", {
      op: "save",
      id: randomUUID(),
      name,
      prompt: "Prepare a summary for review",
      zone: "America/New_York",
      wall:
        "2090-10-10T" +
        ["07:00", "10:00", "15:00", "18:00", "19:00", "20:00"][i],
      daily: true,
      enabled: i !== 2,
    });
    assert(result.ok, "fixture schedule " + result.status);
  }
}

// A stand-in for the guest display. It follows controller/computer.ts: one
// lease per display, leaving keeps it paused and only resume hands it back.
// Use the real guest through check-computers before trusting input behaviour.
export async function mockComputer(page, options = {}) {
  const shot = await page.context().browser().newPage();
  await shot.setViewportSize({ width: 1024, height: 680 });
  await shot.setContent(
    `<body style="margin:0;font:22px system-ui;background:#26303c;color:#eee"><div style="margin:70px auto;width:760px;height:480px;border-radius:12px;background:#f5f6f8;color:#222;padding:34px;box-sizing:border-box"><h2>Launch checklist</h2><p>Review the announcement</p><p>Check the page on a phone</p><p>Confirm the time with the team</p></div>`,
  );
  const value = (await shot.screenshot({ type: "jpeg", quality: 60 })).toString(
    "base64",
  );
  await shot.close();
  const displays = new Map();
  const log = [];
  const control = {
    log,
    displays,
    local: options.local ?? true,
    down: false,
    refuse: "",
    display(bot) {
      if (!displays.has(bot))
        displays.set(bot, {
          open: false,
          mode: "view",
          generation: randomUUID(),
          token: "",
        });
      return displays.get(bot);
    },
  };
  await page.route("**/computer?*", async (route) => {
    const bot = new URL(route.request().url()).searchParams.get("conversation");
    const data = route.request().postDataJSON();
    const d = control.display(bot);
    log.push({ bot, op: data.op, kind: data.kind, at: Date.now() });
    const reply = (status, json) => route.fulfill({ status, json });
    if (data.op === "targets")
      return reply(200, { local: control.local, remote: false });
    if (!control.local || control.down)
      return reply(503, {
        error: control.down
          ? "The Linux desktop disconnected. Reconnect to check its state."
          : "Linux computer not configured for this workspace.",
      });
    if (control.refuse === data.op)
      return reply(503, { error: "The Linux desktop did not answer." });
    const owns = !!d.token && data.token === d.token;
    const state = (extra = {}) => ({
      generation: d.generation,
      task: d.task,
      mode: owns
        ? "manual"
        : d.token || d.other
          ? "busy"
          : d.paused
            ? "paused"
            : "view",
      ...extra,
    });
    if (data.op === "preview")
      return reply(200, d.open ? state({ value }) : { value: null });
    d.open = true;
    if (data.op === "frame") return reply(200, state({ value }));
    if (data.op === "take") {
      if (d.token || d.other)
        return reply(423, { error: "Another window has control." });
      d.generation = randomUUID();
      d.token = randomUUID();
      d.paused = true;
      return reply(200, {
        generation: d.generation,
        mode: "manual",
        value: d.token,
      });
    }
    if (data.op === "resume" || data.op === "leave") {
      if (!owns)
        return reply(409, {
          error: "The controls changed. Refresh the screen and try again.",
        });
      d.token = "";
      d.generation = randomUUID();
      if (data.op === "resume") d.paused = false;
      return reply(200, {
        generation: d.generation,
        mode: d.paused ? "paused" : "view",
      });
    }
    return reply(200, state({ value: null }));
  });
  return control;
}

// Headless recordings have no pointer, so draw one that shows each click.
export async function showPointer(page) {
  await page.addInitScript(() => {
    if (window !== top) return;
    addEventListener("DOMContentLoaded", () => {
      const dot = document.createElement("div");
      dot.id = "pointer";
      dot.popover = "manual";
      dot.setAttribute("aria-hidden", "true");
      dot.style.cssText =
        "position:fixed;inset:auto;left:0;top:0;width:18px;height:18px;margin:-9px;padding:0;border:2px solid #fff;border-radius:50%;background:#5aa2ffb0;pointer-events:none;transition:scale .12s";
      document.body.append(dot);
      const raise = () => {
        dot.hidePopover();
        dot.showPopover();
      };
      dot.showPopover();
      // Stay above menus and dialogs opened later.
      document.addEventListener(
        "toggle",
        (e) => e.target !== dot && raise(),
        true,
      );
      addEventListener(
        "pointermove",
        (e) => {
          dot.style.left = e.clientX + "px";
          dot.style.top = e.clientY + "px";
        },
        true,
      );
      addEventListener("pointerdown", () => (dot.style.scale = ".6"), true);
      addEventListener("pointerup", () => (dot.style.scale = ""), true);
    });
  });
}
export async function pointAt(page, target) {
  const node =
    typeof target === "string"
      ? page.getByRole("button", { name: target, exact: true }).last()
      : target;
  await node.waitFor();
  await node.scrollIntoViewIfNeeded();
  const box = await node.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
    steps: 18,
  });
  await page.waitForTimeout(180);
  await node.click();
}
