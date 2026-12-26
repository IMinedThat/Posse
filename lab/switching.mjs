import assert from "node:assert/strict";
import { database } from "./design-fixture.mjs";

// What the window shows when an answer comes late, gets lost, or belongs to a
// chat that isn't open anymore. Everything is invented and stays on this
// computer. All checks run, so two versions can be compared.
export async function switching({ page, request, path }) {
  const db = await database(path);
  const failed = [];
  const check = async (what, run) => {
    try {
      await run();
      console.log("ok      " + what);
    } catch (error) {
      failed.push(what);
      console.log("FAILED  " + what + "\n  " + error.message.split("\n")[0]);
    }
  };
  const json = async (route, body) => {
    const r = await request(route, body);
    assert.ok(r.ok, route + " " + r.status);
    return r.json();
  };
  const make = async (name) =>
    (
      await json("/bots", {
        op: "create",
        name,
        avatar: 7,
        category: "My bots",
      })
    ).id;
  const row = (name) => page.locator(`.row[title="${name}"]`);
  const open = async (name) => {
    await row(name).click();
    await page.getByLabel("Message " + name).waitFor();
    await page.locator(".composer .model-chip").waitFor();
  };
  const opOf = (route) => route.request().postDataJSON()?.op;
  // Runs something with one kind of request handled in another way.
  const during = async (url, handle, run) => {
    await page.route(url, handle);
    try {
      await run();
    } finally {
      await page.unroute(url, handle);
    }
  };
  const conceal = (value) =>
    page.evaluate((value) => {
      window.concealed = value;
      document.dispatchEvent(new Event("visibilitychange"));
    }, value);

  const [ada, ben] = [await make("Ada"), await make("Ben")];
  for (const id of [ada, ben])
    await db.query(
      `WITH made AS (
         INSERT INTO runs(id,conversation,prompt,status,seen_status,created,changed)
         SELECT gen_random_uuid(),$1,'Question '||n,'done','done',at,at
         FROM (SELECT n,now()-interval '1 day'+n*interval '1 minute' AS at FROM generate_series(1,40) n) s RETURNING id,prompt,created)
       INSERT INTO events(run,kind,value)
       SELECT id,kind,CASE kind WHEN 'user' THEN prompt ELSE 'A few words about it.' END
       FROM made CROSS JOIN (VALUES(1,'user'),(2,'text'),(3,'done')) k(o,kind) ORDER BY created,o`,
      [id],
    );
  await page.addInitScript(() => {
    window.concealed = false;
    Object.defineProperty(document, "hidden", { get: () => window.concealed });
    Object.defineProperty(document, "visibilityState", {
      get: () => (window.concealed ? "hidden" : "visible"),
    });
  });
  await page.reload();
  await row("Ben").waitFor();
  const alert = page.locator(
    "article small[role=alert], .thread small[role=alert], main small[role=alert]",
  );
  const lost = "Lost connection. Check the conversation before resending.";

  await check("a failed send is reported in its own chat only", async () => {
    await open("Ben");
    await open("Ada");
    const go = Promise.withResolvers();
    const arrived = Promise.withResolvers();
    await during(
      "**/send?*",
      async (route) => {
        arrived.resolve();
        await go.promise;
        await route.abort();
      },
      async () => {
        await page.getByLabel("Message Ada").fill("Only for Ada");
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await arrived.promise;
        await open("Ben");
        go.resolve();
        await page.waitForTimeout(400);
        const wrong = await alert.filter({ hasText: lost }).count();
        await open("Ada");
        const words = await page.getByLabel("Message Ada").inputValue();
        const told = await alert.filter({ hasText: lost }).count();
        await page.getByLabel("Message Ada").fill("");
        assert.equal(wrong, 0, "Ben's chat shows Ada's failure");
        assert.equal(words, "Only for Ada", "the message is gone");
        assert.equal(told, 1, "Ada's chat doesn't say what happened");
      },
    );
  });

  await check(
    "a late send leaves the place in another chat alone",
    async () => {
      await open("Ada");
      const go = Promise.withResolvers();
      const arrived = Promise.withResolvers();
      await during(
        "**/send?*",
        async (route) => {
          arrived.resolve();
          await go.promise;
          await route.fulfill({ status: 202, body: "{}" });
        },
        async () => {
          await page.getByLabel("Message Ada").fill("Hello");
          await page.getByRole("button", { name: "Send", exact: true }).click();
          await arrived.promise;
          await open("Ben");
          const turn = page.locator(".turn").last();
          await turn.waitFor();
          await page.waitForTimeout(300);
          await turn.hover();
          await page.mouse.wheel(0, -900);
          await page.waitForTimeout(300);
          const place = () =>
            page.evaluate(
              () => document.querySelector(".turn").parentElement.scrollTop,
            );
          const before = await place();
          const answered = page.waitForResponse("**/send?*");
          go.resolve();
          await answered;
          await page.waitForTimeout(300);
          const after = await place();
          assert.ok(
            Math.abs(after - before) < 2,
            `Ben's chat jumped from ${before} to ${after}`,
          );
        },
      );
    },
  );

  await check("a slow controller still brings news to the list", async () => {
    await open("Ben");
    let asks = true;
    // An open question is looked at every 750 ms. Each answer takes longer.
    await during(
      "**/tasks",
      async (route) => {
        if (opOf(route) !== "counts") return route.continue();
        const response = await route.fetch();
        const counts = await response.json();
        if (asks) counts.approvals = { [ada]: "Send email" };
        await new Promise((ok) => setTimeout(ok, 1100));
        await route.fulfill({ response, json: counts }).catch(() => {});
      },
      async () => {
        await page.reload();
        await row("Ada").getByText("Needs your OK").waitFor();
        asks = false;
        await row("Ada")
          .getByText("Needs your OK")
          .waitFor({ state: "detached", timeout: 7000 });
      },
    );
  });

  await check("queued replies recover after one lost answer", async () => {
    let drop = true;
    const text = page.getByText("Couldn’t load queued replies.");
    await open("Ada");
    await during(
      "**/followups?*",
      (route) =>
        drop && opOf(route) === "list" ? route.abort() : route.continue(),
      async () => {
        await open("Ben");
        await text.waitFor();
        drop = false;
        await text.waitFor({ state: "detached", timeout: 7000 });
      },
    );
  });

  await check("a side chat goes on after one lost look", async () => {
    const id = crypto.randomUUID();
    let looks = 0;
    await during(
      "**/threads?*",
      (route) => {
        const op = opOf(route);
        if (op === "list")
          return route.fulfill({ json: { items: [{ id, name: "Aside" }] } });
        if (op !== "read") return route.continue();
        looks++;
        if (looks === 3) return route.abort();
        const done = looks > 3;
        return route.fulfill({
          json: {
            items: [
              {
                id,
                prompt: "And then?",
                reply: done ? "It is ready." : "",
                anchor: false,
                status: done ? "done" : "running",
              },
            ],
          },
        });
      },
      async () => {
        await open("Ada");
        await page
          .getByRole("button", { name: "Library", exact: true })
          .click();
        await page.getByRole("button", { name: "Aside" }).click();
        const side = page.locator(".side-chat");
        await side.getByText("Thinking", { exact: true }).waitFor();
        await side.getByText("It is ready.").waitFor({ timeout: 7000 });
        assert.equal(
          await side.getByText("Couldn’t load the side chat").count(),
          0,
        );
        await side.getByRole("button", { name: "Back" }).click();
        await page
          .getByRole("button", { name: "Activity", exact: true })
          .click();
      },
    );
  });

  await check("coming back to the window looks at once", async () => {
    await open("Ada");
    await page.waitForTimeout(500);
    await conceal(true);
    const asked = [];
    const note = (r) =>
      asked.push(new URL(r.url()).pathname + " " + r.postDataJSON()?.op);
    page.on("request", note);
    await conceal(false);
    await page.waitForTimeout(250);
    page.off("request", note);
    for (const one of [
      "/tasks counts",
      "/bots list",
      "/automation progress",
      "/routines list",
    ])
      assert.ok(asked.includes(one), one + " waited");
  });

  // Groups and Search chats read whole messages, so they rest with the window.
  const quietly = (what, url, op, enter) =>
    check(what + " rests while the window is hidden", async () => {
      await enter();
      await page.waitForTimeout(600);
      let asked = 0;
      const count = (r) =>
        (asked += r.url().endsWith(url) && r.postDataJSON()?.op === op);
      page.on("request", count);
      try {
        await conceal(true);
        await page.waitForTimeout(300);
        asked = 0;
        await page.waitForTimeout(5500);
        const hidden = asked;
        await conceal(false);
        await page.waitForTimeout(300);
        console.log(`        ${what}: ${hidden} requests in 5.5 s hidden`);
        assert.equal(hidden, 0);
        assert.ok(asked > hidden, "coming back doesn't look at once");
      } finally {
        page.off("request", count);
        await conceal(false);
      }
    });
  await json("/rooms", {
    op: "create",
    name: "Launch room",
    members: [
      { id: ada, role: "" },
      { id: ben, role: "" },
    ],
  });
  await page.reload();
  await quietly("A group chat", "/rooms", "read", async () => {
    await page.locator(".room-row", { hasText: "Launch room" }).click();
    await page.locator(".discussion").waitFor();
  });
  await quietly("Search chats", "/tasks", "list", async () => {
    await open("Ada");
    await page.keyboard.press("Meta+k");
    await page.getByLabel("Search messages").waitFor();
  });
  await db.end();
  assert.deepEqual(failed, []);
}
