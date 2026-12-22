import assert from "node:assert/strict";
export async function branches({ page, click, request, stop, start }) {
  const field = page.getByPlaceholder("Message Chief of Staff");
  await field.fill("@Sc");
  await page.getByRole("option", { name: "AI Scout" }).waitFor();
  await field.press("Enter");
  assert.equal(await field.inputValue(), "@AI Scout ");
  assert.equal(await page.locator(".turn").count(), 0);
  await field.fill("Name a city in Canada.");
  await click("Send");
  await page.getByLabel("Stop", { exact: true }).waitFor();
  await field.fill("Which province is it in?");
  await click("Queue reply");
  await page.locator(".turn").nth(1).waitFor({ timeout: 60000 });
  await page
    .getByRole("button", { name: "Reply", exact: true })
    .nth(1)
    .waitFor({ timeout: 60000 });
  const more = async (name) => {
    await page.locator(".response").last().hover();
    await page
      .locator(".response")
      .last()
      .getByRole("button", { name: "More reply actions" })
      .click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  await more("Reply details");
  await page.locator(".answer-info:popover-open b").first().waitFor();
  await page.keyboard.press("Escape");
  await more("Like reply");
  await click("Reply");
  await page
    .locator(".response")
    .first()
    .getByRole("button", { name: "Reply", exact: true })
    .click();
  assert.equal(await page.locator(".quote").count(), 2);
  await click("Remove quote");
  await click("Remove quote");
  await more("Ask a side question");
  await page.getByLabel("Rewind to this reply").check();
  await page
    .getByLabel("Side question", { exact: true })
    .fill("Who lives there?");
  await click("Ask");
  await page.locator(".side-chat .mine").nth(1).waitFor();
  await page
    .getByLabel("Stop side reply")
    .waitFor({ state: "detached", timeout: 60000 });
  const api = async (body, bot = "main") =>
    (await (await request("/threads?conversation=" + bot, body)).json()).items;
  const [{ id }] = await api({ op: "list" });
  const turns = await api({ op: "read", thread: id });
  assert.equal(turns.length, 3);
  assert.equal(turns[1].anchor, true);
  assert.equal(turns[2].status, "done");
  assert.equal(turns[0].anchor, true);
  assert.deepEqual(await api({ op: "read", thread: id }, "scout"), []);
  assert.equal(await page.locator(".turn").count(), 2);
  await click("Rename chat");
  await page.getByLabel("Chat name").fill("Canadian cities");
  await click("Save name");
  await page.getByText("Canadian cities", { exact: true }).waitFor();
  for (const [owner, previous] of [
    ["scout", "Canadian cities"],
    ["main", "Who lives there?"],
  ]) {
    assert.equal(
      (
        await request("/threads?conversation=" + owner, {
          op: "rename",
          thread: id,
          previous,
          name: "Wrong",
        })
      ).status,
      409,
    );
  }
  await page
    .locator(".side-chat")
    .getByRole("button", { name: /Back/ })
    .click();
  await more("Ask a side question");
  await page.getByLabel("Review with a different local model").check();
  await page
    .getByLabel("Side question", { exact: true })
    .fill("Check the province.");
  await click("Ask");
  await page.locator(".side-chat .mine").nth(1).waitFor();
  await page
    .getByLabel("Stop side reply")
    .waitFor({ state: "detached", timeout: 60000 });
  const [review] = await api({ op: "list" });
  const reviewed = await api({ op: "read", thread: review.id });
  assert.equal(reviewed[1].selection, "Independent review");
  assert.notEqual(reviewed[1].model, reviewed[0].model);
  assert.equal(reviewed[1].status, "done");
  const question = page.getByLabel("Side question", { exact: true });
  await question.fill("Draft for review only");
  await page.addStyleTag({
    content:
      ".side-chat { max-height: 150px !important; } .side-chat > * { flex-shrink: 0 }",
  });
  const pane = page.locator(".side-chat");
  await pane.evaluate((el) => {
    el.scrollTop = 70;
  });
  await page.waitForFunction(() =>
    Object.keys(localStorage).some(
      (k) => k.endsWith(".scroll") && localStorage[k] === "70",
    ),
  );
  await click("Hide details");
  await click("Show details");
  assert.equal(await question.inputValue(), "Draft for review only");
  await pane.locator(".mine").first().waitFor();
  assert.equal(await pane.evaluate((el) => el.scrollTop), 70);
  await field.fill("Unsaved draft");
  await stop();
  await start();
  await page.reload();

  await page.waitForFunction(
    () =>
      document.querySelector(".composer textarea")?.value === "Unsaved draft",
  );
  await question.waitFor();
  assert.equal(await question.inputValue(), "Draft for review only");
  await page
    .locator(".side-chat")
    .getByRole("button", { name: /Back/ })
    .click();
  await click("Library");
  assert.equal(
    await page
      .locator(".entry")
      .filter({ hasText: "Draft for review only" })
      .count(),
    0,
  );
  await page.locator(".entry").filter({ hasText: "· Draft" }).first().waitFor();
  await page.locator(".entry").filter({ hasText: "Canadian cities" }).click();
  await page.locator(".side-chat .mine").nth(1).waitFor();
  assert.equal(await question.inputValue(), "");
  assert.equal(await page.locator(".turn").count(), 2);
  console.log(
    "Queued reply, branch context, owner scoping and restored side conversation passed",
  );
}
