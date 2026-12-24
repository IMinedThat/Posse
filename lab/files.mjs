import { Client } from "pg";
import assert from "node:assert/strict";
import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

export async function testFiles({ page, request, path, origin, crash, start }) {
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).last();
  const toggle = page.getByRole("switch", { name: "Save replies as files" });
  const dir = path + "library-main-0/";
  const headers = {
    authorization: "Bearer " + readFileSync(path + "owner", "utf8"),
  };
  const events = async () =>
    (await (await fetch(origin + "/export", { headers })).json()).events;
  const propose = async () => {
    await button("Save as text file").click();
    await button("Allow once").waitFor();
    const event = (await events()).at(-1);
    assert.equal(event.kind, "fileReview");
    assert.equal(
      event.value,
      await page.locator("p.reply").last().textContent(),
    );
    return { id: event.run, ticket: event.seq };
  };
  await toggle.waitFor();
  assert.equal(await toggle.isChecked(), false);
  assert.equal(await button("Save as text file").count(), 0);
  await toggle.click();
  const denied = await propose();
  assert.equal((await request("/saved", denied)).status, 409);
  assert.equal(
    (await request("/write?conversation=scout", denied)).status,
    409,
  );
  assert.equal(
    (await request("/write", { ...denied, ticket: denied.ticket + 1 })).status,
    409,
  );
  await button("Deny").click();
  await page.getByText("File not saved", { exact: true }).waitFor();
  assert.equal((await request("/write", denied)).status, 409);
  const revoked = await propose();
  await toggle.click();
  await page.getByText("File permission turned off").waitFor();
  assert.ok(!existsSync(dir));
  await toggle.click();
  assert.equal((await request("/write", revoked)).status, 409);
  const approved = await propose();
  await button("Allow once").click();
  const name = "Reply-" + approved.ticket + ".txt";
  await page.getByText(name + " saved to Library").waitFor();
  assert.equal((await request("/write", approved)).status, 409);
  assert.deepEqual(readdirSync(dir), [name]);
  assert.equal(statSync(dir + name).mode & 0o777, 0o600);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: name + " Download copy" }).click(),
  ]);
  const content = readFileSync(await download.path(), "utf8");
  assert.equal(content, readFileSync(dir + name, "utf8"));
  assert.equal(content, await page.locator("p.reply").last().textContent());
  assert.equal(
    (
      await fetch(origin + "/file?conversation=scout&id=" + approved.id, {
        headers,
      })
    ).status,
    404,
  );
  const collision = await propose();
  const target = dir + "Reply-" + collision.ticket + ".txt";
  writeFileSync(target, "existing", { flag: "wx" });
  await button("Allow once").click();
  await page.getByText(/Could not verify the file/).waitFor();
  assert.equal(readFileSync(target, "utf8"), "existing");
  console.log(
    "File denial, revocation, scope, verified download and no overwrite passed",
  );

  // Test database only. Hold the receipt insert after publication, then kill
  // the worker. The lock disappears with this cluster's connections.
  for (const missing of [false, true]) {
    const client = new Client({
      host: "127.0.0.1",
      port: process.env.NATIVE_SMOKE === "1" ? 55448 : 55443,
      user: "postgres",
      database: "postgres",
      password: readFileSync(path + "password", "utf8"),
    });
    client.on("error", () => {});
    await client.connect();
    try {
      if (!missing) {
        const expired = await propose();
        await client.query(
          "UPDATE runs SET created=now()-interval '6 minutes' WHERE id=$1",
          [expired.id],
        );
        assert.equal((await request("/write", expired)).status, 409);
        await page.getByText("Approval expired", { exact: true }).waitFor();
      }
      await client.query(`CREATE OR REPLACE FUNCTION hold_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN PERFORM pg_advisory_xact_lock(82732); RETURN NEW; END $$;
      CREATE OR REPLACE TRIGGER hold_receipt BEFORE INSERT ON events FOR EACH ROW
      WHEN (NEW.kind='written') EXECUTE FUNCTION hold_receipt();
      SELECT pg_advisory_lock(82732)`);
      const action = await propose();
      const file = dir + "Reply-" + action.ticket + ".txt";
      const pending = request("/write", action).catch(() => null);
      for (let i = 0; i < 100 && !existsSync(file); i++) await delay(30);
      const inode = statSync(file).ino;
      await crash();
      await pending;
      if (missing) unlinkSync(file);
      await start();
      const receipts = (await events()).filter((e) => e.run === action.id);
      assert.equal(receipts.at(-1).kind, missing ? "error" : "written");
      assert.equal(
        receipts.filter((e) => e.kind === "written").length,
        missing ? 0 : 1,
      );
      if (missing) assert.ok(!existsSync(file));
      else assert.equal(statSync(file).ino, inode);
      assert.equal((await request("/write", action)).status, 409);
      await page.reload();
      await page.locator(".model-chip", { hasText: "Qwen 2.5" }).waitFor();
    } finally {
      await client.end();
    }
  }
  console.log(
    "Crash recovery verified existing receipt and left missing file absent",
  );
  writeFileSync(dir + name, "edited locally");
  assert.equal(
    (await fetch(origin + "/file?id=" + approved.id, { headers })).status,
    404,
  );
  await button("Bot settings").click();
  await page.locator('[data-page="More settings"]').click();
  await button("Clear conversation").click();
  await button("Delete permanently").click();
  await page.locator(".welcome .greeting").waitFor();
  assert.deepEqual(
    readdirSync(dir).sort(),
    [name, "Reply-" + collision.ticket + ".txt"].sort(),
  );
  assert.equal(readFileSync(dir + name, "utf8"), "edited locally");
  assert.equal(readFileSync(target, "utf8"), "existing");
  console.log(
    "Clear removed verified outputs and preserved edited and conflicting files",
  );
}
