import assert from "node:assert/strict";

// The library as a person uses it: find a service, add it with one press or
// sign in first, try it, and use it from a chat. The services are stand-ins.
export async function library({ page, request, fixture }) {
  const { library } = fixture;
  const out = process.env.FLOW_OUT;
  const shot = async (name) => {
    if (!out) return;
    await page.waitForTimeout(350);
    await page.screenshot({ path: `.lab/${out}/library-${name}.png` });
  };
  const dialog = page.getByRole("dialog");
  const press = (name) =>
    dialog.getByRole("button", { name, exact: true }).click();
  const list = async (bot) => {
    const response = await request("/integrations?conversation=" + bot, {
      action: "list",
    });
    const text = await response.text();
    assert.ok(!text.includes("person:grant"), "a pass never reaches the page");
    return JSON.parse(text);
  };
  const open = async (name) => {
    await dialog.getByPlaceholder("Find integrations").fill(name);
    await dialog.locator(".connection").first().click();
  };
  // Exercise sign-in and cancellation without launching a browser or calling Composio.
  const empty = { configured: false, durable: true, accounts: [], grants: [] };
  let first = true;
  const signin = async (route) => {
    const body = route.request().postDataJSON();
    if (body?.action !== "apps") return route.fallback();
    if (body.op === "state" && first) {
      first = false;
      return route.fulfill({ status: 503, json: {} });
    }
    if (body.op === "signin") {
      return route.fulfill({
        json: {
          ...empty,
          login: {
            attempt: "fixture",
            code: "ABCD-1234",
            url: "https://example.invalid",
          },
        },
      });
    }
    return route.fulfill({ json: empty });
  };
  await page.route("**/integrations?*", signin);
  await page.getByRole("button", { name: "Marketplace", exact: true }).click();
  await dialog.getByText("Couldn’t load · Retry").click();
  await press("Sign in with Composio");
  await dialog.getByText("ABCD-1234").waitFor();
  await press("Cancel sign-in");
  await dialog.getByText("Use a project key instead").click();
  await dialog.getByPlaceholder("ak_…").waitFor();
  await press("Close");
  await page.unroute("**/integrations?*", signin);
  // Two accounts can share a bot. A pending sign-in grants no access.
  const managed = async (route) => {
    const body = route.request().postDataJSON();
    if (body?.action !== "apps" || body.op !== "state") return route.fallback();
    await route.fulfill({
      json: {
        configured: true,
        durable: true,
        accounts: [
          { id: "a", app: "gmail", label: "Office", active: true },
          { id: "b", app: "gmail", label: "Personal", active: true },
          { id: "c", app: "github", label: "Pending", active: false },
          { id: "d", app: "googledocs", label: "School", active: true },
        ],
        grants: ["a", "b"].map((account) => ({
          account,
          conversation: "scout",
          level: "read",
        })),
      },
    });
  };
  await page.route("**/integrations?*", managed);
  await page.getByRole("button", { name: "Marketplace", exact: true }).click();
  await dialog.getByText("2 installed · 1 bot with access").click();
  const catalogSearch = dialog.getByPlaceholder("Find integrations");
  for (const term of ["Office", "AI Scout", "Personal"]) {
    await catalogSearch.fill(term);
    assert.equal(await dialog.locator(".connection").count(), 1);
    await dialog.locator(".connection").getByText("Gmail").waitFor();
  }
  await catalogSearch.fill("Pending");
  await dialog.getByText("No matching integrations.").waitFor();
  await catalogSearch.fill("School");
  await dialog.getByText("No bots have access").waitFor();
  await press("Close");
  await page.unroute("**/integrations?*", managed);
  console.log(
    "Managed apps are searchable by account and bot without counting duplicate grants",
  );
  await page.getByRole("button", { name: "Marketplace", exact: true }).click();
  assert.deepEqual(await dialog.locator(".market-grid").count(), 9);
  await shot("shelves");
  await press("See all 10");
  assert.equal(await dialog.locator(".connection").count(), 10);
  await press("All");
  // People search for what they want to do, not for a brand.
  await dialog.getByPlaceholder("Find integrations").fill("travel");
  assert.equal(await dialog.locator(".connection").count(), 2);
  await dialog.getByPlaceholder("Find integrations").fill("zzz");
  await dialog.getByText("Nothing here matches “zzz”.").waitFor();

  await open("flights");
  await dialog
    .getByText("Posse sends the tool inputs directly to Flights")
    .waitFor();
  assert.equal(await dialog.getByLabel("Server URL").count(), 0);
  await shot("flights");
  await press("Add for all bots");
  await dialog.getByText("Added for all your bots.").waitFor();
  const go = dialog.getByRole("button", { name: "Try it" });
  assert.ok(await go.isDisabled());
  await dialog.getByLabel("From", { exact: true }).fill("Lisbon");
  await dialog.getByLabel("To", { exact: true }).fill("Rome");
  await dialog.getByLabel("Leave", { exact: true }).fill("2027-02-05");
  await go.click();
  await dialog.locator(".receipt").getByText("46 USD").waitFor();
  await shot("result");
  assert.deepEqual(library.asked.at(-1), {
    name: "search-flight",
    arguments: {
      currency: "USD",
      flyFrom: "Lisbon",
      flyTo: "Rome",
      departureDate: "05/02/2027",
    },
  });
  assert.equal((await list("scout")).items.length, 1);
  console.log("One press added a service for every bot and plain boxes ran it");

  await press("All integrations");
  await open("notion");
  await press("Connect read only");
  const everyone = dialog.getByLabel("All current and future bots");
  assert.ok(!(await everyone.isChecked()));
  await everyone.check();
  assert.ok(
    await dialog.getByRole("button", { name: "Add for all bots" }).isDisabled(),
  );
  await press("Sign in to Notion");
  const link = new URL(await dialog.getByLabel("Sign-in link").inputValue());
  await shot("sign-in");
  assert.equal(link.origin, "https://mcp.notion.com");
  const origin = new URL(page.url()).origin;
  assert.equal(
    link.searchParams.get("redirect_uri"),
    origin + "/oauth/connect",
  );
  const back = (state) =>
    fetch(
      origin + "/oauth/connect?" + new URLSearchParams({ state, code: "x" }),
    );
  const refused = await back("wrong");
  assert.equal(refused.status, 400);
  assert.match(await refused.text(), /go back to Posse|Go back to Posse/);
  const done = await back(link.searchParams.get("state"));
  assert.equal(done.status, 200);
  const said = await done.text();
  assert.match(said, /Notion is connected/);
  assert.ok(!said.includes("person:grant"));
  // The page notices by itself and suggests searching.
  const search = dialog.getByRole("radio", { name: /^Search/ });
  await search.waitFor();
  assert.ok(await search.isChecked());
  assert.equal(await dialog.getByRole("radio").count(), 2, "only reading");
  await shot("choose");
  await press("Add for all bots");
  await dialog.getByLabel("Query").fill("launch");
  await press("Try it");
  await dialog.locator(".receipt").getByText("Launch plan: May 4").waitFor();
  await shot("account");
  const rows = async () =>
    (
      await Promise.all(
        ["main", "scout"].map(async (b) => (await list(b)).items),
      )
    ).map((items) => items.find((i) => i.url.includes("notion")));
  assert.ok((await rows()).every((r) => r.enabled && r.authenticated));
  console.log("Sign-in, reading-only choices and a renewed pass worked");

  // New wording is ignored. A new input needs a press, for all bots at once.
  library.version = 2;
  await press("Try it");
  await dialog
    .getByText("This tool changed since you added it.")
    .first()
    .waitFor();
  const old = await rows();
  await shot("changed");
  await press("Update");
  await dialog.getByText("Now using the new version.").waitFor();
  const fresh = await rows();
  assert.ok(fresh.every((r, i) => r.pin !== old[i].pin && r.inputs));
  await dialog.getByLabel("Query").fill("launch");
  await press("Try it");
  await dialog.locator(".receipt").getByText("Launch plan: May 4").waitFor();
  console.log("A changed tool stopped, then one press updated every bot");

  await press("Sign out");
  await dialog.getByText("Signed out of Notion.").waitFor();
  await dialog.getByRole("button", { name: "Sign in to Notion" }).waitFor();
  assert.ok((await rows()).every((r) => r.status === "Sign in"));
  await shot("signed-out");
  assert.equal(library.signedOut, 1);
  const [row] = await rows();
  const denied = await request("/integrations?conversation=main", {
    action: "read",
    id: row.id,
    revision: row.revision,
    generation: row.generation,
    args: { query: "x" },
  });
  assert.equal(denied.status, 409);
  await press("Close");
  console.log("Signing out stopped every bot and told the service");

  const box = page.locator(".composer textarea");
  await box.fill("Use flights and tell me the cheapest one");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const card = page.getByLabel("Review tool access");
  await card.getByLabel("From", { exact: true }).fill("Lisbon");
  await card.getByLabel("To", { exact: true }).fill("Rome");
  await card.getByLabel("Leave", { exact: true }).fill("2027-02-05");
  await shot("chat");
  await card.getByRole("button", { name: "Run once" }).click();
  await card.waitFor({ state: "detached" });
  let task;
  for (let i = 0; i < 150; i++) {
    task = (
      await (
        await request("/tasks", { op: "list", source: "Tool", bot: "main" })
      ).json()
    ).items[0];
    if (task && !["queued", "running"].includes(task.status)) break;
    await page.waitForTimeout(400);
  }
  assert.equal(task?.status, "done");
  assert.match(task.reply, /46/);
  await shot("answer");
  assert.equal(library.asked.at(-1).name, "search-flight");
  console.log("A chat used the service and answered from its result");
}
