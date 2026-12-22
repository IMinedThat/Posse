import assert from "node:assert/strict";
export async function freshDisplay({ page, request, click, stop, start }) {
  if (process.env.CHECK_COMPUTERS !== "1")
    throw Error("Requires disposable guest accounts");
  const create = await request("/bots", {
    op: "create",
    name: "Navigator",
    category: "My bots",
    avatar: 11,
    engine: "codex",
  });
  assert.equal(create.status, 201);
  const { id } = await create.json();
  const display = async (op, options = {}, code = 200, bot = id) => {
    const response = await request("/computer?conversation=" + bot, {
      op,
      ...options,
    });
    assert.equal(response.status, code, op);
    return response.json();
  };
  assert.equal((await display("preview")).value, null);
  const { generation } = await display("state");
  assert.ok((await display("frame")).value.length > 100);
  await display("claim", { shared: true });
  await display("claim", { shared: true }, 423, "scout");
  const shared = await display("state", { shared: true });
  await display("release", { shared: true, generation: shared.generation });
  await display("take", { generation });
  await stop();
  await start();
  const fresh = await display("state");
  assert.equal(fresh.mode, "paused");
  assert.notEqual(fresh.generation, generation);
  const takeover = await display("take", { generation: fresh.generation });
  const lease = { generation: takeover.generation, token: takeover.value };
  const tabs = (await display("tabs", lease)).value;
  assert.ok(tabs.length);
  assert.equal((await display("tabs", lease)).value[0].id, tabs[0].id);
  await display("activate", { ...lease, tab: tabs[0].id });
  await display("tabs", { ...lease, token: "stale" }, 409);
  await display("resume", {
    generation: takeover.generation,
    token: takeover.value,
  });
  await page.reload();
  await page.locator('[data-placement="' + id + '"]').click();
  await click("Add");
  await click("Teach a task");
  await click("Demonstrate on computer");
  await click("Take control");
  await click("Record steps");
  await page.locator(".computer img").click({ position: { x: 40, y: 40 } });
  await page.keyboard.press("z");
  await page.getByText("Recording paused for privacy.").waitFor();
  await click("Discard recording");
  assert.equal(
    await page.getByLabel("Steps", { exact: true }).inputValue(),
    "",
  );
  await click("Demonstrate on computer");
  await click("Reclaim control");
  await click("Record steps");
  await page.locator(".computer img").click({ position: { x: 40, y: 40 } });
  await click("Tab");
  await page.waitForTimeout(600);
  await click("Pause recording");
  await click("Check first target");
  await page.getByText(/first target has no recognized label/i).waitFor();
  await click("Finish");
  await page.getByRole("dialog", { name: "Teach a task" }).waitFor();
  const steps = await page.getByLabel("Steps", { exact: true }).inputValue();
  assert.match(steps, /Click at/);
  assert.match(steps, /Press Tab/);
  await page.getByLabel("Task name").fill("Export report");
  await page
    .getByLabel("Steps", { exact: true })
    .fill(steps + "\nReview the report for {{date}}. Stop before export.");
  await click("Save task");
  await page.locator(".skill > summary").click();
  const inputOps = [];
  page.on("request", (r) => {
    if (r.url().includes("/computer?") && r.method() === "POST") {
      const op = r.postDataJSON().op;
      if (["checkStep", "input", "automate"].includes(op)) inputOps.push(op);
    }
  });
  await click("Test task");
  await page.getByLabel("date", { exact: true }).fill("2026-12-04");
  await click("Test on computer");
  await click("Take control to test");
  await page.getByText(/Step 1 of 3/).waitFor();
  await page
    .getByAltText("Task test preview")
    .click({ position: { x: 40, y: 40 } });
  await page.getByText("Unknown target. Review the step manually.").waitFor();
  assert.ok(await page.getByRole("button", { name: "Next step" }).isDisabled());
  assert.deepEqual(inputOps, ["checkStep"]);
  await click("Correct steps");
  const field = page.getByLabel("Steps", { exact: true });
  assert.ok(!(await field.inputValue()).includes("2026-12-04"));
  await page.getByText("Review unclear targets").click();
  await click("Apply to draft");
  assert.match(
    await field.inputValue(),
    /Stop before clicking an unverified target/,
  );
  const original = await (
    await request("/skills?conversation=" + id, { op: "list" })
  ).json();
  assert.match(original.skills[0].steps, /Click at/);
  await field.fill("Check the report for {{date}}.\nStop before export.");
  await click("Save task");
  await page.locator(".skill > summary").click();
  await click("Test task");
  await page.getByLabel("date", { exact: true }).fill("2026-12-06");
  await click("Test on computer");
  await click("Take control to test");
  await page
    .getByText(/Step 1 of 2 · Check the report for 2026-12-06/)
    .waitFor();
  await click("Next step");
  await page.getByText("Stopped before an action that needs review.").waitFor();
  assert.deepEqual(inputOps, ["checkStep"]);
  await click("End test");
  console.log(
    "Read-only rehearsal stopped on an unknown target and before export after owner correction",
  );
  await click("Use in chat");
  await page.getByLabel("date", { exact: true }).fill("2026-12-05");
  await click("Preview in chat");
  await page
    .getByRole("dialog", { name: "Task inputs" })
    .waitFor({ state: "detached" });
  assert.match(
    await page.locator(".composer textarea").inputValue(),
    /2026-12-05/,
  );
  const skills = (
    await (await request("/skills?conversation=" + id, { op: "list" })).json()
  ).skills;
  assert.equal(skills.length, 2);
  assert.ok(!JSON.stringify(skills).includes("2026-12-"));
  assert.ok(!skills[0].steps.includes("2026-12-05"));
  const state = await display("state");
  const latest = await display("take", { generation: state.generation });
  const roster = await (await request("/bots", { op: "list" })).json();
  const bot = roster.bots.find((b) => b.id === id);
  assert.equal(
    (
      await request("/bots?conversation=" + id, {
        op: "trash",
        layout: roster.revision,
        revision: bot.identity_revision,
        generation: bot.generation,
      })
    ).status,
    200,
  );
  await display(
    "tabs",
    { generation: latest.generation, token: latest.value },
    404,
  );
  const newBot = await (
    await request("/bots", {
      op: "create",
      name: "Navigator 2",
      category: "My bots",
      avatar: 11,
      engine: "codex",
    })
  ).json();
  assert.ok(newBot.id && newBot.id !== id);
  await display(
    "tabs",
    { generation: latest.generation, token: latest.value },
    409,
    newBot.id,
  );
  console.log(
    "Privacy pause, discard, variable replay preview and stale takeover after deletion passed",
  );
  console.log(
    "New bot private desktop, shared handoff, restart, takeover and teaching passed",
  );
}
