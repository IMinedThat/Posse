import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
export async function testMobile({
  browser,
  path,
  origin,
  request,
  stop,
  start,
}) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  await context.grantPermissions(["notifications"], { origin });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  if (process.argv.includes("--mock-screen")) {
    assert.notEqual(process.env.CHECK_COMPUTERS, "1");
    await (await import("./design-fixture.mjs")).mockComputer(page);
  }
  await page.goto(pathToFileURL(path + "open.html").href);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await page
    .locator(".model-chip", { hasText: "Qwen 2.5" })
    .waitFor({ state: "attached" });
  if (!(await button("Bot settings").isVisible())) {
    await button("More").tap();
    await page.getByRole("menuitem", { name: "Details" }).tap();
  }
  await button("Bot settings").tap();
  await page.locator('[data-page="More settings"]').tap();
  await button("Enable background alerts").tap();
  await button("Turn off background alerts").waitFor();
  const client = await context.newCDPSession(page);
  const registered = new Promise((resolve) =>
    client.on(
      "ServiceWorker.workerRegistrationUpdated",
      ({ registrations }) => {
        const r = registrations.find((row) => row.scopeURL === origin + "/");
        if (r) resolve(r.registrationId);
      },
    ),
  );
  await client.send("ServiceWorker.enable");
  const registrationId = await Promise.race([
    registered,
    delay(3000).then(() => {
      throw Error("Registration missing");
    }),
  ]);
  await client.send("ServiceWorker.deliverPushMessage", {
    origin,
    registrationId,
    data: "synthetic",
  });
  await page.waitForFunction(async () =>
    (await (await navigator.serviceWorker.ready).getNotifications()).some(
      (n) => n.tag === "workspace",
    ),
  );
  console.log(
    "Chromium delivered synthetic push to the real registered service worker",
  );
  await button("Close").tap();
  if (await button("Chief of Staff’s screen").isVisible())
    await button("Chief of Staff’s screen").tap();
  else {
    await button("More").tap();
    await page.getByRole("menuitem", { name: "Watch screen" }).tap();
  }
  await page.getByAltText("Live Linux desktop").waitFor();
  await page
    .getByRole("button", { name: /^(Take control|Reclaim control)$/ })
    .tap();
  await page
    .getByAltText("Live Linux desktop")
    .tap({ position: { x: 50, y: 55 } });
  const field = page.getByPlaceholder("Type on this screen");
  await field.fill("touch");
  const sent = page.waitForResponse(
    (r) =>
      r.url().includes("/computer") &&
      r.request().postDataJSON().text === "touch",
  );
  await button("Type").tap();
  assert.ok((await sent).ok());
  await button("Select region").tap();
  await page.getByAltText("Choose a screen region").waitFor();
  await button("Discard selection").tap();
  await button("Return control").tap();
  await button("Take control").waitFor();
  await button("Close").tap();
  const { code } = await (await request("/routines", { op: "invite" })).json();
  const paired = await context.newPage();
  await paired.goto(origin);
  await paired.getByPlaceholder("Pairing code").fill(code);
  await paired.getByRole("button", { name: "Pair", exact: true }).tap();
  await paired.getByLabel("Message Chief of Staff").waitFor();
  await stop();
  await paired.getByText("Reconnecting…").waitFor();
  await paired.getByLabel("Message Chief of Staff").fill("Offline greeting");
  await paired.getByRole("button", { name: "Send", exact: true }).tap();
  await paired.getByText("Waiting to send · Offline greeting").waitFor();
  await start();
  await paired.getByText("Reconnecting…").waitFor({ state: "hidden" });
  await paired
    .locator("article")
    .filter({ hasText: "Offline greeting" })
    .waitFor();
  await delay(2400);
  assert.equal(
    await paired
      .locator("article")
      .filter({ hasText: "Offline greeting" })
      .count(),
    1,
  );
  console.log(
    "Touch takeover, text input, handback and companion recovery on 390px viewport passed",
  );
  await context.close();
}
