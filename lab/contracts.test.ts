import test from "node:test";
import assert from "node:assert/strict";
import { config, localUrl } from "./connectors.ts";
import { hermesDenial } from "./adapter.ts";
import { supported } from "./contracts.ts";
import { fixture } from "./fixture.ts";
const base = "http://127.0.0.1:8080/v1";
const binding = { url: "http://127.0.0.1:8080/mcp", token: "secret-canary" };
for (const engine of ["codex", "hermes"] as const) {
  test(
    engine + " renders only the selected binding and excludes credentials",
    () => {
      const enabled = config(engine, base, binding);
      assert.ok(enabled.includes(binding.url));
      assert.ok(!enabled.includes(binding.token));
      assert.match(enabled, /LAB_TOKEN/);
      assert.doesNotMatch(config(engine, base), /LAB_TOKEN|notes/);
      const local = config(engine, base, { local: true });
      assert.match(local, /notes.mjs/);
      assert.doesNotMatch(local, /LAB_TOKEN/);
      assert.equal(config(engine, base, binding), enabled);
    },
  );
}
test("lab rejects remote URLs, credentials and configuration injection", () => {
  for (const bad of [
    "https://example.com",
    "http://name@127.0.0.1/",
    "http://127.0.0.1/\n[servers]",
    "http://127.0.0.1/?key=x",
  ])
    assert.throws(() => localUrl(bad));
});
test("selected model, provider, engine and auth must be available together", () => {
  const first = {
    engine: "a",
    provider: "local",
    model: "small",
    auth: "none",
  };
  const list = [
    first,
    { engine: "b", provider: "local", model: "large", auth: "key" },
  ];
  assert.ok(supported(first, list));
  assert.ok(!supported({ ...first, auth: "key" }, list));
  assert.ok(!supported({ ...first, engine: "b" }, list));
});
test("lab server refuses another bot’s credential", async () => {
  const a = await fixture(),
    b = await fixture();
  try {
    for (const [token, status] of [
      [a.binding.token, 200],
      [b.binding.token, 401],
    ] as const) {
      const r = await fetch(a.binding.url, {
        method: "POST",
        headers: { authorization: "Bearer " + token },
        body: JSON.stringify({ method: "tools/list", id: 1 }),
      });
      assert.equal(r.status, status);
      await r.text();
    }
  } finally {
    a.close();
    b.close();
  }
});

test("Hermes denies only the explicit single-request rejection option", () => {
  const deny = { kind: "reject_once", optionId: "deny" };
  assert.deepEqual(
    hermesDenial([{ kind: "allow_once", optionId: "allow" }, deny]),
    { outcome: "selected", optionId: "deny" },
  );
  for (const options of [
    null,
    [],
    [{ kind: "allow_once", optionId: "deny" }],
    [{ kind: "reject_always", optionId: "deny" }],
  ]) {
    assert.deepEqual(hermesDenial(options), { outcome: "cancelled" });
  }
});
test("Hermes profiles use direct tool names without automatic extension installs", () => {
  const profile = JSON.parse(config("hermes", base, binding));
  assert.equal(profile.security.allow_lazy_installs, false);
  assert.equal(profile.tools.tool_search.enabled, "off");
  assert.equal(profile.auxiliary.title_generation.enabled, false);
  assert.ok(profile.gateway.unmanaged_idle_exit_seconds > 0);
});
