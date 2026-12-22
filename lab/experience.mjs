import assert from "node:assert/strict";

export async function testExperience({ page, click }) {
  const theme = async (name) => {
    await page.locator('html[data-appearance="' + name + '"]').waitFor();
    assert.equal(
      await page.evaluate(
        () => getComputedStyle(document.body).backgroundColor,
      ),
      name === "light" ? "rgb(255, 255, 255)" : "rgb(9, 9, 9)",
    );
  };
  await page.emulateMedia({ colorScheme: "light" });
  await theme("dark");
  await page.setViewportSize({ width: 1220, height: 820 });
  await page.locator(".composer").waitFor();
  assert.equal(
    await page.getByRole("button", { name: "Add routine" }).count(),
    0,
  );
  await page.screenshot({
    animations: "disabled",
    path: ".lab/chat-desktop.png",
  });
  // A working local model needs no setup text. The choice stays one step away.
  await page.locator(".welcome strong").waitFor();
  assert.equal(await page.locator(".welcome small").count(), 0);
  assert.equal(await page.locator(".recent-header").count(), 0);
  await page.locator("header").hover();
  await click("Review model and connection");
  await click("Connection");
  const picker = page.getByRole("combobox", { name: "Connection" });
  await picker.selectOption("gemini");
  await page.getByText(/Enter your provider key/).waitFor();
  await picker.selectOption("none");
  await page.getByText(/You’re using a local model/).waitFor();
  await click("Close");
  await page.reload();
  await page.getByText("Local · Automatic").last().waitFor();
  await click("Create");
  await page.getByRole("button", { name: "New group chat" }).waitFor();
  await page.keyboard.press("Escape");
  await click("Find a bot");
  const search = page.getByLabel("Search bots");
  await search.fill("Scout");
  await search.press("Enter");
  assert.equal(await page.getByLabel("Search messages").inputValue(), "Scout");
  await click("Close");
  await search.fill("");
  await page.locator("header").hover();
  await click("Review model and connection");
  await page.getByLabel("Model for Chief of Staff").waitFor();
  await click("Connection");
  const connection = page.getByRole("combobox", { name: "Connection" });
  assert.equal(await connection.inputValue(), "none");
  await click("Close");
  await click("Settings");
  await page.getByRole("radio", { name: "Dark" }).focus();
  await page.keyboard.press("ArrowRight");
  await theme("light");
  await click("Close");
  await page.reload();
  await page.getByText("Local · Automatic").last().waitFor();
  await theme("light");
  await click("Settings");
  await page.locator(".appearance label", { hasText: "System" }).click();
  await page.emulateMedia({ colorScheme: "dark" });
  await theme("dark");
  await page.emulateMedia({ colorScheme: "light" });
  await theme("light");
  await click("Close");
  await page.setViewportSize({ width: 390, height: 740 });
  // Start with the narrow layout. A desktop window can have its details panel open.
  await page.reload();
  await theme("light");
  await page.screenshot({
    animations: "disabled",
    path: ".lab/chat-phone.png",
  });
  assert.equal(await page.locator(".welcome button").count(), 0);
  const input = page.getByPlaceholder("Message Chief of Staff");
  assert.equal(await input.inputValue(), "");
  await input.focus();
  assert(await input.evaluate((el) => el === document.activeElement));
  assert.equal(await page.locator(".turn").count(), 0);
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await input.fill("Name a French city in one word.");
  await click("Send");
  await page.locator(".turn .reply").first().waitFor({ timeout: 60000 });
  await page.locator(".turn time[datetime]").waitFor();
  await click("Bots");
  await click("Settings");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: "System" }).waitFor();
  assert(
    await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    "Settings must fit a phone",
  );
  await dialog.locator(".appearance label", { hasText: "Dark" }).click();
  await theme("dark");
  await dialog.getByRole("button", { name: "Bots", exact: true }).click();
  await dialog.getByText("Pause all bots", { exact: true }).click();
  await dialog.getByRole("button", { name: "Pause all 2 active bots" }).click();
  await page.getByRole("dialog", { name: "Inactive bots" }).waitFor();
  assert.equal(await page.locator(".inactive-row").count(), 2);
  console.log("Settings paused both bots from the compact layout");
  console.log(
    "Model setup, theme keyboard controls, persistence, system changes and minimal mobile chat passed",
  );
}
