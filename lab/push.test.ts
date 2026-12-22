import test from "node:test";
import assert from "node:assert/strict";
import { alertPhone, validPush } from "../controller/push.ts";
test("mobile push uses only generic text, a fixed Expo destination and no redirects", async () => {
  const token = "ExpoPushToken[abc123456789]";
  assert.equal(validPush("https://example.com"), false);
  assert.equal(
    await alertPhone(token, true, async (url, init) => {
      assert.equal(url, "https://exp.host/--/api/v2/push/send");
      assert.equal(init?.redirect, "error");
      assert.deepEqual(JSON.parse(String(init?.body)), {
        to: token,
        title: "Posse",
        body: "A request needs review.",
        ttl: 120,
      });
      return Response.json({ data: { status: "ok" } });
    }),
    "accepted",
  );
  assert.equal(
    await alertPhone(token, false, async () =>
      Response.json({
        data: { status: "error", details: { error: "DeviceNotRegistered" } },
      }),
    ),
    "remove",
  );
});
