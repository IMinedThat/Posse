// Feed a disposable Linux workspace's one-time login via stdin. Never log the code.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
const base = "http://127.0.0.1:4319";
const code = readFileSync(0, "utf8").trim().split("\n").at(-1);
if (!/^owner-[\w-]{32}$/.test(code))
  throw Error("Supply ./posse login output for a disposable server");
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(90000);
  await page.goto(base);
  await page.getByPlaceholder("Pairing code").fill(code);
  await page.getByRole("button", { name: "Pair", exact: true }).click();
  await page.getByText("Local · Automatic", { exact: true }).first().waitFor();
  const token = await page.evaluate(() => sessionStorage.workspace);
  assert.ok(token && /^[a-f0-9]{64}$/.test(token));
  const headers = { authorization: "Bearer " + token };
  const post = (route, body) =>
    fetch(base + route, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  assert.equal(
    (
      await fetch(base + "/owner-login", {
        method: "POST",
        headers: { authorization: "Bearer " + code },
      })
    ).status,
    401,
  );
  assert.equal((await fetch(base + "/protocol", { headers })).status, 200);
  const roster = await (await post("/bots", { op: "list" })).json();
  assert.ok(roster.engines.some((e) => e.id === "codex" && e.installed));
  console.log("Owner login and replay rejection passed");
  if (process.argv.includes("--restored")) {
    await page
      .getByText("What is the capital of Italy? Reply in one word.", {
        exact: true,
      })
      .first()
      .waitFor();
    assert.ok((await page.locator("p.reply").last().innerText()).trim());
    console.log("Restored conversation passed");
  }
  if (process.argv.includes("--exercise")) {
    const image = await browser.newPage();
    await image.setContent(
      '<p style="font:60px sans-serif">Posse local document</p>',
    );
    for (const [name, body] of [
      ["test.png", await image.screenshot()],
      ["test.pdf", await image.pdf()],
    ]) {
      const response = await fetch(
        base + "/upload?conversation=main&name=" + name,
        { method: "POST", headers, body },
      );
      assert.equal(response.status, 201, name);
      assert.match((await response.json()).body, /local document/i);
    }
    await image.close();
    console.log("Linux OCR and PDF extraction passed");
  }
  if (process.argv.includes("--exercise") || process.argv.includes("--chat")) {
    const input = page.getByPlaceholder("Message Chief of Staff");
    const count = await page.locator("p.reply").count();
    await input.fill("What is the capital of Italy? Reply in one word.");
    await page
      .getByRole("button", { name: "Send", exact: true })
      .last()
      .click();
    const reply = page.locator("p.reply").nth(count);
    await reply.waitFor();
    await page
      .getByRole("button", { name: "Stop", exact: true })
      .waitFor({ state: "hidden" });
    const answer = (await reply.innerText()).trim();
    assert.ok(answer);
    if (!/Rome/i.test(answer))
      console.warn("Model quality warning: expected Rome");
    await page.reload();
    await reply.waitFor();
    assert.equal((await reply.innerText()).trim(), answer);
    console.log("Local chat and history passed");
  }
  if (process.argv.includes("--screen")) {
    const ask = async (op, options = {}) => {
      const result = await post("/computer?conversation=main", {
        op,
        ...options,
      });
      assert.equal(result.status, 200, op + " " + result.status);
      return result.json();
    };
    assert.equal((await ask("targets")).local, true);
    const frame = await ask("frame");
    assert.ok(frame.value.length > 1000);
    const manual = await ask("take", { generation: frame.generation });
    assert.equal(manual.mode, "manual");
    const lease = { generation: manual.generation, token: manual.value };
    await ask("input", { ...lease, kind: "key", key: "Tab" });
    await ask("resume", lease);
    assert.equal(
      (await post("/computer?conversation=main", { ...lease, op: "resume" }))
        .status,
      409,
    );
    console.log("Hosted desktop, input and stale control rejection passed");
  }
  assert.equal((await post("/owner-logout", {})).status, 200);
  assert.equal((await fetch(base + "/protocol", { headers })).status, 401);
  console.log("Browser owner revocation passed");
} finally {
  await browser.close();
}
