import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { database, pointAt, seed, showPointer } from "./design-fixture.mjs";
import { bot, query } from "./engine.mjs";

// Makes the launch pictures and demo in build/launch: a new bot's hello and one
// task, from the request through the approval to the result. The interface, the approval and
// the tool calls are real. The people are fictional, and the model, Calendar
// and Gmail are stand-ins on this computer, so nothing is ever sent.
// Run it from a public export, so private artwork can't appear.
const ask =
  "Find me a free hour on Tuesday, then email Ana to ask if it works for going over the kitchen quote.";
const mail = {
  recipient_email: "ana@example.test",
  subject: "Kitchen quote on Tuesday?",
  body: "Hi Ana,\n\nCould we go over the kitchen quote on Tuesday from 10 to 11? If that doesn’t work, tell me a time that does.\n\nThanks!",
};
const result =
  "Sent. I asked Ana about Tuesday from 10 to 11, which is free in your calendar. I haven’t added anything to it yet.";
// What the stand-in model says first. A real one writes its own.
const hello = "Hi Sam, Olive here. What can I take off your list today?";
const team = [
  [
    "Juno Travel",
    7,
    "Two trains to Lisbon fit your dates. The early one is cheaper.",
  ],
  [
    "Quill Writer",
    17,
    "The newsletter draft is ready. I cut it to four paragraphs.",
  ],
  ["Penny Budget", 8, "Groceries were a little lower this month."],
  ["Echo Meetings", 2, "I saved the notes with three next steps."],
];
export async function launch({ browser, request, path, fixture }) {
  const { provider, plan } = fixture;
  const out = "build/launch";
  mkdirSync(out, { recursive: true });
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  let worker = "main";
  const apps = async (op, data) => {
    const r = await request("/integrations?conversation=" + worker, {
      action: "apps",
      op,
      ...data,
    });
    assert.equal(r.status, 200, op);
    return r.json();
  };

  const ids = [];
  for (const [name, avatar] of team) {
    const made = await request("/bots", {
      op: "create",
      name,
      avatar,
      category: "Everyday",
    });
    assert.equal(made.status, 201);
    ids.push((await made.json()).id);
  }
  const db = await database(path);
  for (const [i, [, , answer]] of team.entries())
    await seed(db, ids[i], "Anything new?", answer, i);
  await db.end();

  // One plan for the main bot, and two apps it has to ask before changing.
  const main = await bot(request, "main");
  const joined = await request("/connection?conversation=main", {
    connection: "chatgpt",
    remote: "gpt-6.2-sol",
    generation: main.generation,
  });
  assert.equal(joined.status, 200);
  await apps("key", { key: provider.key });
  const linked = {};
  for (const app of ["googlecalendar", "gmail"]) {
    await apps("link", { app, label: "Personal" });
    [...provider.accounts].at(-1)[1].status = "ACTIVE";
    for (let i = 0; !linked[app]; i++) {
      assert.ok(i < 100, app + " connects");
      await wait(150);
      linked[app] = (await apps("state")).accounts.find(
        (a) => a.app === app && a.active,
      )?.id;
    }
  }
  const tool = (slug, app) => slug + "_" + linked[app].slice(0, 8);
  provider.run = async (body) => {
    await wait(900);
    return body.tool_slug === "GMAIL_SEND_EMAIL"
      ? { id: "sent" }
      : { free: ["Tuesday 10:00–11:00", "Tuesday 15:30–16:30"] };
  };
  plan.answer = async (body) => {
    // The chat so far goes along, so the errand is looked for first.
    const said = JSON.stringify(body.input);
    if (!said.includes(ask)) {
      if (!said.includes("Say hello to Sam")) return [{ text: "Fine." }];
      await wait(500);
      return [{ text: hello, pace: 60 }];
    }
    await wait(700);
    return [
      [
        {
          text: "I’ll look at Tuesday first. ",
          pace: 45,
          use: tool("GOOGLECALENDAR_FIND_FREE_SLOTS", "googlecalendar"),
          args: {
            time_min: "2030-01-08T09:00:00+01:00",
            time_max: "2030-01-08T18:00:00+01:00",
          },
        },
      ],
      [
        {
          text: "You’re free from 10 to 11. Here’s the email to Ana. ",
          pace: 45,
          use: tool("GMAIL_SEND_EMAIL", "gmail"),
          args: mail,
        },
      ],
      [{ text: result, pace: 45 }],
    ][body.input.filter((x) => x.type === "function_call_output").length];
  };

  const open = async (viewport, theme, deviceScaleFactor = 2) => {
    const page = await browser.newPage({ viewport, deviceScaleFactor });
    page.setDefaultTimeout(18000);
    await page.addInitScript((t) => {
      localStorage.setItem("personal-ai.appearance", t);
      localStorage.setItem(
        "anybot.preferences",
        JSON.stringify({ displayName: "Sam" }),
      );
    }, theme);
    await page.goto(pathToFileURL(path + "open.html").href);
    await page.locator(".composer textarea").waitFor();
    return page;
  };
  const page = await open({ width: 1280, height: 800 }, "Dark", 1);
  await showPointer(page);
  // A new bot's face is drawn by lot. The same one every time suits a demo.
  await page.addInitScript(() => (Math.random = () => 0.62));
  await page.mouse.move(700, 480);
  await page.reload();
  const field = page.locator(".composer textarea");
  await field.waitFor();
  await wait(1200);

  // Frames come straight from the page, which reads better than a recording.
  const frames = out + "/frames";
  rmSync(frames, { recursive: true, force: true });
  mkdirSync(frames);
  const client = await page.context().newCDPSession(page);
  const list = [];
  client.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const file = `${frames}/${String(list.length).padStart(5, "0")}.jpg`;
    writeFileSync(file, Buffer.from(data, "base64"));
    list.push([file, metadata.timestamp]);
    client.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  const at = {};
  const mark = (name) => (at[name] = Date.now() / 1000);
  await client.send("Page.startScreencast", { format: "jpeg", quality: 96 });
  mark("meet");
  await wait(500);
  await pointAt(page, "Create");
  await pointAt(page, page.getByRole("button", { name: "New bot" }).last());
  const dialog = page.getByRole("dialog");
  const naming = dialog.getByPlaceholder("Bot name");
  await naming.waitFor();
  await wait(500);
  await naming.pressSequentially("Olive Errands", { delay: 45 });
  await wait(300);
  await pointAt(page, dialog.getByRole("button", { name: "Mint" }));
  await wait(700);
  await pointAt(page, dialog.getByRole("button", { name: "Create bot" }));
  await page.locator(".turn .reply").getByText(hello).waitFor();
  // Calendar and Gmail are given to it off camera.
  worker = (await (await request("/bots", { op: "list" })).json()).bots.find(
    (b) => b.name === "Olive Errands",
  ).id;
  const { generation } = await bot(request, worker);
  for (const app in linked)
    await apps("access", { id: linked[app], level: "ask", generation });
  await wait(1100);
  mark("ask");
  await pointAt(page, field);
  await field.pressSequentially(ask, { delay: 24 });
  await wait(500);
  await pointAt(page, "Send");
  const card = page.getByRole("region", { name: "Approve change" });
  await card.waitFor();
  mark("approve");
  await wait(600);
  const stills = [];
  for (const theme of ["Dark", "Light"])
    for (const [name, size] of [
      ["desktop", { width: 1280, height: 800 }],
      ["phone", { width: 390, height: 780 }],
    ]) {
      const still = await open({ width: 1280, height: 800 }, theme);
      await still.locator(".row", { hasText: "Olive Errands" }).click();
      await still.setViewportSize(size);
      await still
        .getByRole("region", { name: "Approve change" })
        .getByText(mail.subject)
        .waitFor();
      await still.waitForTimeout(500);
      await still.screenshot({
        path: `${out}/approve-${name}-${theme.toLowerCase()}.png`,
      });
      if (name === "desktop")
        await still.locator(".app-review.here").screenshot({
          path: `${out}/card-${theme.toLowerCase()}.png`,
        });
      stills.push([still, name, theme]);
    }
  assert.ok(!provider.ran.some((r) => r.tool_slug === "GMAIL_SEND_EMAIL"));
  // The bots as the app draws them, for the landing page.
  const faces = await stills[0][0]
    .locator(".chief .face > svg, .row .face > svg")
    .evaluateAll((all) => all.map((svg) => svg.outerHTML));
  writeFileSync(out + "/faces.json", JSON.stringify(faces, null, 1));
  await wait(1200);
  await pointAt(page, card.getByRole("button", { name: "Approve once" }));
  mark("done");
  await page
    .locator(".turn .reply")
    .getByText("added anything to it yet")
    .waitFor();
  await page.mouse.move(700, 480, { steps: 12 });
  await wait(2600);
  mark("end");
  await client.send("Page.stopScreencast");
  for (const [still, name, theme] of stills) {
    await still
      .locator(".turn .reply")
      .getByText("added anything to it yet")
      .waitFor();
    await still.waitForTimeout(400);
    await still.screenshot({
      path: `${out}/done-${name}-${theme.toLowerCase()}.png`,
    });
    await still.close();
  }
  assert.equal(
    provider.ran.filter((r) => r.tool_slug === "GMAIL_SEND_EMAIL").length,
    1,
  );
  assert.equal(await page.locator(".turn .bad").count(), 0);
  assert.equal(
    (await query(path, "SELECT FROM runs WHERE status='failed'")).rowCount ?? 0,
    0,
  );

  // A band above the window names the step and says what is simulated.
  const band = await browser.newPage({ viewport: { width: 1280, height: 64 } });
  const captions = [
    ["meet", "1. A new bot says hello"],
    ["ask", "2. Ask in your own words"],
    ["approve", "3. Read it, then decide"],
    ["done", "4. See what was done"],
  ];
  for (const [name, text] of captions) {
    await band.setContent(
      `<body style="margin:0;height:64px;display:flex;align-items:center;justify-content:space-between;padding:0 24px;background:#111;color:#fff;font:600 22px -apple-system,sans-serif"><span>${text}</span><span style="font-size:15px;font-weight:400;color:#b5b5b5">Simulated example. Fictional people, no real email.</span>`,
    );
    await band.screenshot({ path: `${out}/caption-${name}.png` });
  }
  const start = list.findLast(([, t]) => t <= at.meet) ?? list[0];
  const kept = list.slice(list.indexOf(start));
  writeFileSync(
    out + "/frames.txt",
    kept
      .map(([file, t], i) => {
        const from = Math.max(t, at.meet);
        const to = Math.max(kept[i + 1]?.[1] ?? at.end, from);
        return `file '${file.slice(out.length + 1)}'\nduration ${(to - from).toFixed(4)}`;
      })
      .join("\n") + `\nfile '${kept.at(-1)[0].slice(out.length + 1)}'\n`,
  );
  const between = (from, to) =>
    `enable='between(t,${(from - at.meet).toFixed(2)},${(to - at.meet).toFixed(2)})'`;
  execFileSync("ffmpeg", [
    ...["-loglevel", "error", "-y"],
    ...["-f", "concat", "-safe", "0", "-i", out + "/frames.txt"],
    ...captions.flatMap(([name]) => ["-i", `${out}/caption-${name}.png`]),
    "-filter_complex",
    "[0:v]fps=30,scale=1280:800,pad=1280:864:0:64:color=0x111111[a];" +
      `[a][1:v]overlay=0:0:${between(at.meet, at.ask)}[b];` +
      `[b][2:v]overlay=0:0:${between(at.ask, at.approve)}[c];` +
      `[c][3:v]overlay=0:0:${between(at.approve, at.done)}[d];` +
      `[d][4:v]overlay=0:0:${between(at.done, at.end + 1)}`,
    ...["-map_metadata", "-1", "-pix_fmt", "yuv420p"],
    ...["-c:v", "libx264", "-crf", "18", "-preset", "slow"],
    ...["-movflags", "+faststart", out + "/posse-demo.mp4"],
  ]);
  // GitHub plays this one inside a README, where it can't play the video.
  execFileSync("ffmpeg", [
    ...["-loglevel", "error", "-y", "-i", out + "/posse-demo.mp4"],
    "-filter_complex",
    "[0:v]fps=10,scale=960:-1:flags=lanczos,split[a][b];" +
      "[a]palettegen=max_colors=96:stats_mode=diff[p];" +
      "[b][p]paletteuse=dither=none:diff_mode=rectangle",
    out + "/posse-demo.gif",
  ]);
  rmSync(frames, { recursive: true });
  rmSync(out + "/frames.txt");
  console.log(
    "Launch pictures and demo are in",
    out,
    (at.end - at.meet) | 0,
    "s",
  );
}
