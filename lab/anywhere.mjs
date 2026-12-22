import { gateway, privateAddress } from "../deploy/companion.mjs";
import { request as https } from "node:https";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import assert from "node:assert/strict";
export async function anywhere({ c, request, path }) {
  assert.equal(privateAddress("0.0.0.0"), false);
  assert.equal(privateAddress("100.64.1.1"), true);
  const key = path + "tls.key",
    cert = path + "tls.crt";
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "ignore" },
  );
  const server = gateway(
    { key: readFileSync(key), cert: readFileSync(cert) },
    4318,
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const post = (token, body = {}, route = "/companion?conversation=main") =>
    new Promise((resolve, reject) => {
      const req = https(
        {
          hostname: "127.0.0.1",
          servername: "localhost",
          port: server.address().port,
          path: route,
          method: "POST",
          ca: readFileSync(cert),
          headers: { authorization: "Bearer " + token },
        },
        (res) => {
          let text = "";
          res.on("data", (d) => (text += d));
          res.on("end", () =>
            resolve({ status: res.statusCode, ...JSON.parse(text) }),
          );
        },
      );
      req.on("error", reject);
      req.end(JSON.stringify(body));
    });
  try {
    const pair = async (fileApproval) => {
      const { code } = await (
        await request("/routines", { op: "invite", fileApproval })
      ).json();
      const r = await post(code, {}, "/pair");
      assert.equal(r.status, 200);
      assert.equal((await post(code, {}, "/pair")).status, 401);
      return r.token;
    };
    const plain = await pair(false),
      reviewer = await pair(true);
    assert.equal((await post(plain, {}, "/preferences")).status, 404);
    assert.equal(
      (await post(plain, {}, "/companion?conversation=scout")).status,
      401,
    );
    assert.equal(
      (
        await post(plain, {
          op: "push",
          pushToken: "ExpoPushToken[abc123456789]",
        })
      ).status,
      400,
    );
    const revision = async () =>
      (await c.query("SELECT file_revision FROM conversations WHERE id='main'"))
        .rows[0].file_revision;
    assert.equal(
      (
        await request("/permission", {
          revision: await revision(),
          enabled: true,
        })
      ).status,
      200,
    );
    const source = randomUUID();
    await c.query(
      "INSERT INTO runs(id,conversation,prompt,status) VALUES($1,'main','Draft for mobile approval','done')",
      [source],
    );
    await c.query(
      "INSERT INTO events(run,kind,value) VALUES($1,'text','Sample reply')",
      [source],
    );
    const propose = async () => {
      const id = randomUUID();
      assert.equal(
        (await request("/propose", { revision: await revision(), id, source }))
          .status,
        202,
      );
      const { review } = await post(reviewer);
      assert.equal(review.body, "Sample reply");
      assert.equal(review.id, id);
      return { id, ticket: review.ticket, op: "approveFile" };
    };
    const { deliverAlerts } = await import("../controller/push.ts");
    await c.query(
      "UPDATE devices SET push_cursor=(SELECT coalesce(max(seq),0)::text FROM events),push_token='ExpoPushToken[abc123456789]' WHERE file_approval",
    );
    const one = await propose();
    const seen = [];
    const send = async (token, review) => {
      seen.push([token, review]);
      return "accepted";
    };
    await deliverAlerts(c, send);
    await deliverAlerts(c, send);
    assert.deepEqual(seen, [["ExpoPushToken[abc123456789]", true]]);
    console.log("Push event claim and duplicate suppression passed");
    assert.equal((await post(plain)).review, undefined);
    assert.equal((await post(plain, one)).status, 409);
    assert.equal(
      (await post(reviewer, { ...one, ticket: one.ticket + 1 })).status,
      409,
    );
    assert.equal(
      (await post(reviewer, { ...one, op: "denyFile" })).status,
      200,
    );
    assert.equal((await post(reviewer, one)).status, 409);
    const two = await propose();
    assert.equal((await post(reviewer, two)).status, 200);
    assert.equal((await post(reviewer, two)).status, 409);
    assert.equal(
      readFileSync(
        path + "library-main-0/Reply-" + two.ticket + ".txt",
        "utf8",
      ),
      "Sample reply",
    );
    const three = await propose();
    const d = (
      await (await request("/routines", { op: "list" })).json()
    ).devices.find((x) => x.file_approval);
    await request("/routines", { op: "revoke", id: d.id });
    assert.equal((await post(reviewer, three)).status, 401);
    console.log(
      "TLS pairing, gateway route limits, denial, exact-once file approval, revocation passed",
    );
  } finally {
    server.closeAllConnections();
    server.close();
  }
  if (process.env.TEST_SECOND_DISPLAY === "1") {
    const ask = (op, fields = {}) =>
      request("/computer", { remote: true, op, ...fields });
    const frame = await (await ask("frame")).json();
    assert.ok(frame.value?.length > 500);
    const manual = await (
      await ask("take", { generation: frame.generation })
    ).json();
    assert.equal(manual.mode, "manual");
    assert.equal(
      (
        await ask("resume", {
          generation: manual.generation,
          token: manual.value,
        })
      ).status,
      200,
    );
    assert.equal(
      (await ask("take", { generation: frame.generation })).status,
      409,
    );
    assert.equal((await ask("claim", { shared: true })).status, 400);
    console.log(
      "Secondary Linux SSH screen, takeover, handback and stale lease rejection passed",
    );
  }
}
