import assert from "node:assert/strict";
import { fixture } from "./plans.mjs";

// Most people have no model on their computer. Posse then asks for ChatGPT or
// Claude, and every bot answers with the one that gets connected.
export async function noLocal({ page, click, request, start, stop }) {
  const out = process.env.FLOW_OUT;
  const shot = async (name) => {
    if (!out) return;
    await page.waitForTimeout(400);
    await page.screenshot({ path: `.lab/${out}/no-local-${name}.png` });
  };
  const list = async () =>
    (await (await request("/bots", { op: "list" })).json()).bots;
  const create = async (name) => {
    const r = await request("/bots", {
      op: "create",
      name,
      avatar: 7,
      category: "My bots",
    });
    assert.equal(r.status, 201);
    return (await r.json()).id;
  };
  const until = async (check, what) => {
    for (let i = 0; i < 80; i++) {
      if (await check()) return;
      await new Promise((ok) => setTimeout(ok, 250));
    }
    assert.fail(what);
  };
  const chip = page.locator(".model-chip");
  const menu = page.locator(".model-picker");

  // Nothing is connected yet. Setup can wait, and there is a way back to it.
  const setup = page.getByRole("region", { name: "Set up Posse" });
  await setup.getByRole("button", { name: "Set up later" }).click();
  await setup.waitFor({ state: "detached" });
  await page
    .getByRole("button", { name: "Connect ChatGPT or Claude", exact: true })
    .waitFor();
  assert.equal(await page.getByText("Qwen").count(), 0);
  assert.equal(await page.getByText("Local AI").count(), 0);
  await shot("fresh");
  await chip.click();
  await menu.waitFor();
  assert.equal(await menu.getByRole("tab", { name: "Local AI" }).count(), 0);
  assert.equal(
    await menu
      .getByRole("tab", { name: "ChatGPT", exact: true })
      .getAttribute("aria-selected"),
    "true",
  );
  await shot("menu");
  await page.keyboard.press("Escape");
  await create("Early Bot");
  assert.ok((await list()).every((b) => b.auth === "none"));

  // ChatGPT is connected, but its models can't be read at first.
  const service = await fixture();
  try {
    service.plan.down = true;
    await stop();
    await start(false, service.env);
    await new Promise((ok) => setTimeout(ok, 1000));
    assert.ok((await list()).every((b) => b.auth === "none"));
    service.plan.down = false;
    // The window asks this while someone signs in.
    assert.equal(
      (await request("/preferences", { op: "accounts" })).status,
      200,
    );
    await until(
      async () => (await list()).every((b) => b.auth === "chatgpt"),
      "bots didn't take the plan",
    );
    await until(
      async () => (await chip.innerText()).includes("GPT-6.2"),
      "the open chat didn't notice",
    );
    const box = page.locator(".composer textarea");
    await box.fill("Hello there");
    await click("Send");
    await page.getByText("Fine.", { exact: true }).waitFor();
    await shot("connected");
    await chip.click();
    await menu.getByRole("option").first().waitFor();
    assert.equal(await menu.getByRole("tab", { name: "Local AI" }).count(), 0);
    await shot("models");
    await page.keyboard.press("Escape");

    // A new bot starts on what the others use.
    const id = await create("Late Bot");
    const late = (await list()).find((b) => b.id === id);
    assert.equal(late.auth, "chatgpt");
    assert.equal(late.remote_model, "gpt-6.2-sol");
    console.log("Without a local model, every bot uses the connected plan");
  } finally {
    service.close();
  }
}
