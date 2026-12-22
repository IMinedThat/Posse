import { bot } from "./engine.mjs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
export async function testTools({
  page,
  click,
  send,
  request,
  crash,
  start,
  path,
  pid,
}) {
  const toggle = page.getByRole("switch", { name: "Save replies as files" });
  for (const [name, engine, scope] of [
    ["Chief of Staff", "codex", "main"],
    ["AI Scout", "hermes", "scout"],
  ]) {
    if (scope === "scout")
      await page
        .locator(".roster")
        .getByRole("button", { name: /AI Scout/ })
        .click();
    await page.getByPlaceholder("Message " + name).waitFor();
    assert.equal((await bot(request, scope)).engine, engine);
    await click("Library");
    await toggle.waitFor();
    assert.equal(await toggle.isChecked(), false);
    await toggle.click();
    await page
      .locator('[aria-label="Save replies as files"][aria-checked=true]')
      .waitFor();
    const ask = async (body) => {
      await page.getByPlaceholder("Message " + name).fill("/file " + body);
      await click("Send");
      await page.getByRole("button", { name: "Allow once" }).waitFor();
      assert.equal(
        await page.locator(".bubble .reply").last().innerText(),
        body,
      );
    };
    await ask("discard");
    await click("Deny");
    await page.getByText("File not saved", { exact: true }).waitFor();
    assert.ok(!existsSync(path + "library-" + scope + "-0"));
    await ask("keep " + engine);
    await click("Allow once");
    await page.getByText(/\.txt saved to Library/).waitFor();
    const dir = path + "library-" + scope + "-0/";
    const files = readdirSync(dir);
    assert.equal(files.length, 1);
    assert.equal(readFileSync(dir + files[0], "utf8"), "keep " + engine);
    assert.equal(
      readdirSync(path).some((n) => n.startsWith("tool-")),
      false,
    );
    console.log(
      engine + " native MCP review, denial, approval and receipt passed",
    );
  }
  await page.getByPlaceholder("Message AI Scout").fill("/file interrupt");
  await click("Send");
  await page
    .locator(".progress")
    .getByText("Requesting file review", { exact: true })
    .waitFor();
  const group = pid();
  const members = () =>
    execFileSync("ps", ["-axo", "pid=,pgid="], { encoding: "utf8" })
      .split("\n")
      .filter((l) => +l.trim().split(/\s+/)[1] === group);
  for (let i = 0; i < 60 && members().length < 2; i++) await delay(20);
  assert.ok(members().length >= 2);
  await crash();
  assert.equal(members().length, 0);
  await start();
  await page.reload();
  await page
    .locator(".roster")
    .getByRole("button", { name: /AI Scout/ })
    .click();
  await page
    .getByText("Interrupted by restart. Review before resending.")
    .waitFor();
  assert.equal(readdirSync(path + "library-scout-0").length, 1);
  assert.equal(
    readdirSync(path).some((n) => n.startsWith("tool-")),
    false,
  );
  console.log(
    "Active tool crash reaped the process group and did not replay the write",
  );
}
