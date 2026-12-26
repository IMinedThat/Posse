import assert from "node:assert/strict";
export async function windowTest({ page, click, request, stop, start }) {
  const shot = async (n) =>
    page.screenshot({
      path: ".lab/window-" + n + ".png",
      animations: "disabled",
    });
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page.setViewportSize({ width: 1220, height: 800 });
  await page.locator(".composer").waitFor();
  await shot("home");
  // Without speech recognition here, the microphone explains the system's own.
  const deaf = /\/voice\?/;
  await page.route(deaf, (route) => route.fulfill({ json: { ready: false } }));
  await page.reload();
  await button("Voice").waitFor();
  assert.equal(await button("Start voice call").count(), 0);
  await click("Voice");
  const preview = page.getByLabel("Dictation preview");
  await preview.fill("discard this");
  await click("Discard");
  await click("Voice");
  assert.equal(await preview.inputValue(), "");
  await preview.fill("review this");
  await click("Add to draft");
  const editor = page.locator(".composer textarea");
  assert.equal(await editor.inputValue(), "review this");
  await editor.fill("");
  await page.unroute(deaf);
  const checks = await page.evaluate(async () => {
    const headers = {
      authorization: "Bearer " + sessionStorage.workspace,
      "X-Posse-Protocol": "3",
    };
    const res = await fetch("/protocol", { headers });
    const rejected = await fetch("/send?conversation=main", {
      method: "POST",
      headers: { ...headers, "X-Posse-Protocol": "99" },
      body: "{}",
    });
    const missing = await fetch("/events", { headers });
    const future = await fetch(
      "/events?conversation=main&after=9007199254740991",
      { headers },
    );
    return [
      (await res.json()).events,
      rejected.status,
      missing.status,
      future.status,
    ];
  });
  assert.deepEqual(checks, [[3], 426, 400, 409]);
  const prevent = (locator) =>
    locator.evaluate(
      (el) =>
        !el.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            button: 2,
          }),
        ),
    );
  assert(await prevent(page.locator(".direct article")));
  assert(!(await prevent(page.locator(".composer textarea"))));
  const chief = page.locator(".chief");
  await chief.hover();
  await page.mouse.down({ button: "right" });
  await page.mouse.up({ button: "right" });
  const menu = page.getByRole("menu", { name: "Bot actions" });
  await menu.waitFor();
  await page.locator(".direct article").click();
  await menu.waitFor({ state: "hidden" });
  await click("Bot settings");
  await shot("preferences-bot");
  await page.locator('[data-page="Model"]').click();
  const choice = page.getByLabel("Model for Chief of Staff");
  await choice.waitFor();
  for (const id of ["qwen-0.5b", "auto"]) {
    await choice.locator(`[data-model="${id}"]`).click();
    // Choosing goes back to the bot's settings.
    await page.locator('[data-page="Model"]').click();
    await choice
      .locator(`[data-model="${id}"][aria-selected="true"]`)
      .waitFor();
  }
  await click("Close");
  await click("Settings");
  await page.getByLabel("Suggest bots in the sidebar").check();
  await click("Close");
  await click("Add Writing Partner");
  assert.equal(
    await page.getByPlaceholder("Bot name").inputValue(),
    "Writing Partner",
  );
  await click("Close");
  await click("Browse all bots");
  await page.locator(".template").first().waitFor();
  await click("Close");
  await click("Add");
  await shot("add");
  const [picker] = await Promise.all([
    page.waitForEvent("filechooser"),
    click("Attach files"),
  ]);
  await page.route("**/upload?*", (route) => route.abort(), { times: 1 });
  await picker.setFiles({
    name: "notes.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("Meeting notes"),
  });
  await click("Retry upload");
  await page.locator(".file-preview summary").click();
  assert.equal(
    await page.getByLabel("Text in notes.md").inputValue(),
    "Meeting notes",
  );
  await page.locator(".row").filter({ hasText: "AI Scout" }).click();
  assert.equal(await page.locator(".file-preview").count(), 0);
  await page.locator(".chief").click();
  await click("Remove attachment");
  // Only a configured computer earns a row in Activity.
  const computers = process.env.CHECK_COMPUTERS === "1" ? 1 : 0;
  for (let n = 0; n < 10; n++) {
    await click("Library");
    assert.equal(await page.locator(".desktop-tile").count(), 0);
    await click("Activity");
    if (computers) await page.locator(".desktop-tile").waitFor();
    assert.equal(await page.locator(".desktop-tile").count(), computers);
  }
  await click("Settings");
  await page.getByLabel("Your name").fill("Alex");
  await shot("preferences");
  await click("Chats");
  await page.getByRole("switch", { name: "Enter sends a message" }).click();
  await page.getByLabel("Message size").selectOption("Large");
  await shot("preferences-chat");
  await click("Close");
  const composer = page.getByLabel("Message Chief of Staff");
  await composer.fill("Draft");
  await composer.press("Enter");
  assert.equal(await composer.inputValue(), "Draft\n");
  await composer.fill("");
  await click("Settings");
  await click("Chats");
  await page.getByRole("switch", { name: "Enter sends a message" }).click();
  await page.getByLabel("Message size").selectOption("Default");
  await click("Back to General");
  await page.locator('[data-page="Chats"]:focus').waitFor();
  await click("Connectors");
  await click("Manage connectors");
  await click("Bots");
  await shot("templates");
  await page.locator(".template").filter({ hasText: "Day Planner" }).click();
  assert.equal(
    await page.getByPlaceholder("Bot name").inputValue(),
    "Day Planner",
  );
  await click("Close");
  await click("Marketplace");
  await page
    .locator(".connection")
    .filter({ hasText: "Workspace clock" })
    .click();
  assert(await page.getByLabel("All current and future bots").isChecked());
  await shot("install");
  await click("Install for all bots");
  await button("Read time").waitFor();
  await click("All integrations");
  await click("Installed");
  await page.locator(".connection").filter({ hasText: "AI Scout" }).waitFor();
  assert.equal(await page.locator(".connection").count(), 1);
  await page.locator(".connection").click();
  await page.getByLabel("Using as").selectOption("scout");
  await page
    .getByText(
      "Disabling or removing this integration affects only AI Scout.",
      { exact: false },
    )
    .waitFor();
  await click("Remove");
  await page
    .locator(".connection")
    .filter({ hasText: "Chief of Staff" })
    .waitFor();
  // Both bots share a row until the list refreshes.
  await page
    .locator(".connection")
    .filter({ hasText: "AI Scout" })
    .waitFor({ state: "detached" });
  await click("Close");
  const fold = button("My bots");
  await fold.click();
  await page.locator(".roster .row").waitFor({ state: "hidden" });
  await click("Find a bot");
  const search = page.getByLabel("Search bots");
  await search.fill("Scout");
  await page.locator(".roster .row").waitFor();
  await search.fill("");
  await page.locator(".section-title").first().click();
  const pane = page.locator(".details");
  const original = (await pane.boundingBox()).width;
  await page
    .getByRole("separator", { name: "Details width" })
    .press("ArrowLeft");
  assert((await pane.boundingBox()).width > original);
  await page.reload();
  await page.locator(".model-chip", { hasText: "Qwen 2.5" }).waitFor();
  assert((await pane.boundingBox()).width > original);
  await page.getByRole("separator", { name: "Details width" }).press("Home");
  await click("Settings");
  await page.getByLabel("Suggest bots in the sidebar").uncheck();
  await click("Computer");
  await shot("computer-settings");
  await click("Close");
  await composer.fill("Every day at 8 am, Morning brief");
  await click("Send");
  await page
    .locator(".action-card")
    .getByText(/Every day at 8:00/)
    .waitFor();
  await shot("routine");
  await click("Confirm schedule");
  const enabled = page.getByRole("switch", { name: "Enable Morning brief" });
  await enabled.click();
  await page.locator('.schedule-line [aria-checked="false"]').waitFor();
  await enabled.click();
  await page.locator('.schedule-line [aria-checked="true"]').waitFor();
  await click("Library");
  await click("New note");
  await page
    .getByLabel("Note for Chief of Staff")
    .fill("Draft brief on Friday");
  await click("Review note");
  await click("Allow once");
  await page
    .locator(".profile .entry")
    .filter({ hasText: "Draft brief on Friday" })
    .waitFor();
  await click("Activity");
  await page.getByLabel("Filter recent activity").selectOption("Library");
  await page
    .locator(".activity-list button.entry")
    .filter({ hasText: "Draft brief on Friday" })
    .waitFor();
  await shot("scheduled");
  await click("Add");
  const [dialog] = await Promise.all([
    page.waitForEvent("filechooser"),
    click("Attach files"),
  ]);
  await dialog.setFiles({
    name: "cities.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Paris is in France. OriginalAppendix"),
  });
  await page.locator(".file-preview").waitFor();
  await composer.fill("What city is mentioned?");
  await click("Send");
  await page
    .locator(".turn .sent-files")
    .filter({ hasText: "cities.txt" })
    .waitFor();
  await page.locator(".file-preview").waitFor({ state: "hidden" });
  await button("Reply").waitFor({ timeout: 60000 });
  assert.match(await page.locator(".turn .reply").last().innerText(), /Paris/);
  const docs = (
    await (await request("/documents?conversation=main", { op: "list" })).json()
  ).files;
  const originalFile = docs.find((f) => f.name === "cities.txt");
  assert.ok(originalFile);
  const get = { op: "get", id: originalFile.id };
  assert.equal(
    (await request("/documents?conversation=scout", get)).status,
    404,
  );
  assert.equal(
    Buffer.from(
      (await (await request("/documents?conversation=main", get)).json())
        .encoded,
      "base64",
    ).toString(),
    "Paris is in France. OriginalAppendix",
  );
  for (const bot of ["main", "scout"]) {
    const query = "OriginalAppendix";
    const files = await (
      await request("/documents?conversation=" + bot, { op: "list", query })
    ).json();
    assert.equal(files.files.length, bot === "main" ? 1 : 0);
    const found = await (
      await request("/tasks", { op: "list", bot, query })
    ).json();
    assert.equal(found.items.length, bot === "main" ? 1 : 0);
  }
  const revision = {
    op: "edit",
    version: 0,
    id: originalFile.id,
    comment: "Review",
    body: "Updated copy",
  };
  assert.equal(
    (await request("/documents?conversation=scout", revision)).status,
    404,
  );
  assert.equal(
    (await request("/documents?conversation=main", revision)).status,
    200,
  );
  assert.equal(
    (await request("/documents?conversation=main", revision)).status,
    409,
  );
  const versions = (
    await (
      await request("/documents?conversation=main", {
        op: "history",
        id: originalFile.id,
      })
    ).json()
  ).versions;
  assert.equal(versions[0].body, "Updated copy");
  assert.match(versions[1].body, /OriginalAppendix/);
  assert.equal(
    (
      await request("/documents?conversation=main", {
        ...revision,
        version: 1,
        body: versions[1].body,
      })
    ).status,
    200,
  );
  await shot("with-document");
  await click("Marketplace");
  await click("For developers");
  assert.equal(await page.locator(".market-grid .connection").count(), 19);
  await shot("market");
  await click("Close");
  await click("Bot settings");
  await shot("settings");
  await click("Close");
  await click("Create");
  await click("New bot");
  await page.locator('[placeholder="Bot name"]:focus').waitFor();
  assert(await button("Create bot").isDisabled(), "a bot needs a name");
  assert.equal(await page.locator('.looks [aria-pressed="true"]').count(), 2);
  await click("Cancel");
  await click("Create");
  await click("New bot");
  // Every shape in the picker wears the chosen color.
  await click("Mint");
  await page.waitForFunction(() => {
    const faces = [...document.querySelectorAll(".looks .portraits svg")];
    return (
      faces.length > 0 &&
      faces.every((face) => face.outerHTML.toLowerCase().includes("#39da99"))
    );
  });
  await click("Octopus avatar");
  await page.getByPlaceholder("Bot name").fill("Reel Edit");
  await page.getByText("More options", { exact: true }).click();
  await page
    .getByPlaceholder("What should this bot focus on?")
    .fill("Help me plan my next short film.");
  await shot("new");
  await click("Create bot");
  const input = page.getByLabel("Message Reel Edit");
  await input.waitFor();
  await page
    .locator(".turn .reply")
    .getByText("Hey Alex! What are we working on?")
    .waitFor();
  const created = (
    await (await request("/bots", { op: "list" })).json()
  ).bots.find((b) => b.name === "Reel Edit");
  const tools = async (id) =>
    (
      await (
        await request("/integrations?conversation=" + id, { action: "list" })
      ).json()
    ).items;
  const inherited = (await tools(created.id)).find(
    (i) => i.provider === "clock",
  );
  assert(inherited?.enabled);
  assert.notEqual(inherited.id, (await tools("main"))[0].id);
  assert.equal(
    (await tools("scout")).length,
    0,
    "Revoked bot stays disconnected",
  );
  await input.fill("Name a French city.");
  await input.press("Shift+Enter");
  await page.keyboard.type("In one word.");
  assert.match(await input.inputValue(), /\nIn one/);
  await input.press("Enter");
  // The hello comes first, and the answer after it.
  const answer = page.locator(".turn", { hasText: "Name a French city." });
  await answer
    .getByRole("button", { name: "Reply", exact: true })
    .waitFor({ timeout: 60000 });
  await answer.locator(".response").hover();
  await shot("conversation");
  await answer.getByRole("button", { name: "More reply actions" }).click();
  await page.getByRole("menuitem", { name: "Pin reply" }).click();
  await page.locator(".reply-marks").waitFor();
  await click("Library");
  await page.locator(".pinned-list button").click();
  await page.locator(".turn.task-focus").waitFor();
  await shot("pinned");
  await click("Search this chat");
  assert.equal(await page.getByLabel("Filter by bot").inputValue(), created.id);
  await click("Close");
  await page.locator(".mine").hover();
  await click("Schedule this message");
  await page.getByText("When should I do that?").waitFor();
  await click("Cancel");
  await answer.locator(".response").hover();
  await answer.getByRole("button", { name: "More reply actions" }).click();
  await page.getByRole("menuitem", { name: "Unpin reply" }).click();
  await page.locator(".reply-marks").waitFor({ state: "detached" });
  await answer.getByRole("button", { name: "Reply", exact: true }).click();
  await page.locator(".quote").waitFor();
  await input.fill("What river is it on?");
  await page.locator(".chief").click();
  assert.equal(await page.locator(".quote").count(), 0);
  await page.locator(".row").filter({ hasText: "Reel Edit" }).click();
  assert.equal(await input.inputValue(), "What river is it on?");
  await click("Remove quote");
  await click("Bot settings");
  await click("Change avatar");
  assert.equal(
    await page.getByPlaceholder("What should this bot focus on?").inputValue(),
    "Help me plan my next short film.",
  );
  assert.equal(
    await button("Octopus avatar").getAttribute("aria-pressed"),
    "true",
  );
  await click("Close");
  if (process.env.CHECK_COMPUTERS === "1") {
    await page.locator(".chief").click();
    const preview = async (shared) =>
      (
        await request("/computer?conversation=main", { op: "preview", shared })
      ).json();
    assert.equal((await preview(false)).value, null);
    assert.equal((await preview(true)).value, null);
    await click("Chief of Staff’s screen");
    await page.locator(".computer img").waitFor({ timeout: 115000 });
    await page.locator("main[data-docked]").waitFor();
    await composer.fill("Draft alongside the desktop");
    await shot("docked");
    // The guest remembers a pause that an earlier run left behind.
    await button("Take control").or(button("Reclaim control")).waitFor();
    if (await button("Reclaim control").count()) {
      await click("Reclaim control");
      await click("Return control");
      await page.getByText("Control returned").waitFor();
    }
    await click("Take control");
    await button("Return control").waitFor();
    await click("Expand");
    await click("Return control");
    await page.getByText("Control returned").waitFor();
    await button("Take control").waitFor();
    await click("Close");
    assert.equal(await composer.inputValue(), "Draft alongside the desktop");
    await page.locator(".desktop-tile img").waitFor();
    assert.equal((await preview(true)).value, null);
    await page.locator(".row").filter({ hasText: "AI Scout" }).click();
    await page.locator('[aria-label="AI Scout’s screen"]').waitFor();
    assert.equal(await page.locator(".desktop-tile img").count(), 0);
    await click("Library");
    assert.equal(await page.locator(".desktop-tile").count(), 0);
    console.log(
      "Private preview, side-by-side, takeover, handback and switch passed",
    );
  }
  await click("Settings");
  await click("Chats");
  await page.getByLabel("Message size").selectOption("Large");
  await page.getByRole("switch", { name: "Enter sends a message" }).click();
  await click("Close");
  await stop();
  await start();
  await page.reload();
  await page.locator("main[data-size=Large][data-enter=false]").waitFor();
  await page.locator(".row").filter({ hasText: "Reel Edit" }).click();
  await button("Reply").last().waitFor();
  await click("Bot settings");
  await click("Change avatar");
  assert.equal(
    await button("Octopus avatar").getAttribute("aria-pressed"),
    "true",
  );
  assert.equal((await tools("scout")).length, 0);
  assert(
    (await tools(created.id)).some((i) => i.provider === "clock" && i.enabled),
  );
  console.log(
    "Controller restart preserved preferences, portrait, conversation and grant opt-out",
  );
  console.log(
    "Window, roster, editor, catalog, multiline chat, quote and identity checks passed",
  );
}
