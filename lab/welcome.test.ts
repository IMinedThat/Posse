import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  createSpecialist,
  propose,
  teachingRequest,
} from "../controller/actions.ts";
import { delegation } from "../controller/delegation.ts";
import { standalone } from "../controller/local-first.ts";
import { profileChange } from "../controller/preset.ts";
import type { Accounts } from "../ui/accounts.tsx";
import { computerIntent } from "../ui/intent.ts";
import {
  firstRequest,
  keepProgress,
  progress,
  stepOf,
} from "../ui/welcome-steps.ts";

const kept = new Map<string, string>();
let full = false;
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (full) throw Error("QuotaExceededError");
      kept.set(key, value);
    },
    removeItem: (key: string) => kept.delete(key),
  },
});
beforeEach(() => {
  kept.clear();
  full = false;
});

const accounts = (now: Partial<Accounts> = {}) =>
  ({ subscription: false, claude: false, signing: false, ...now }) as Accounts;

test("setup follows what Posse knows, so it picks up where it was", () => {
  const at = (
    now?: Partial<Accounts>,
    more: Partial<Parameters<typeof stepOf>[0]> = {},
  ) => {
    const { step, brand } = stepOf({
      state: now && accounts(now),
      ready: false,
      ...more,
    });
    return brand ? step + " " + brand : step;
  };
  assert.equal(at(), "opening");
  assert.equal(at({}), "choose");
  assert.equal(at({}, { pick: "chatgpt" }), "choose");
  assert.equal(at({}, { pick: "claude" }), "claude claude");
  assert.equal(at({ signing: true }), "waiting chatgpt");
  assert.equal(at({ claudeSigning: true }), "waiting claude");
  assert.equal(at({ subscription: true }), "starting chatgpt");
  assert.equal(at({ claude: true }, { pick: "claude" }), "starting claude");
  // A plan that is connected but doesn't work is not a dead end.
  assert.equal(at({ subscription: true }, { skip: "chatgpt" }), "choose");
  assert.equal(
    at({ subscription: true, claude: true }, { skip: "chatgpt" }),
    "starting claude",
  );
  // Whatever else is going on, a bot that can answer comes first.
  assert.equal(at({ signing: true }, { ready: true }), "meet");
  assert.equal(at(undefined, { ready: true }), "meet");
});

test("what someone typed is kept for one workspace until they are done", () => {
  assert.deepEqual(Object.values(progress("a")).filter(Boolean), []);
  keepProgress("a", { name: "Juniper", request: "", waiting: "chatgpt" });
  assert.equal(progress("a").name, "Juniper");
  assert.equal(progress("a").request, "", "an emptied request stays empty");
  assert.equal(progress("a").waiting, "chatgpt");
  assert.equal(progress("b").name, undefined);
  keepProgress("a");
  assert.equal(kept.size, 0);
  // Damaged or foreign values never reach the page.
  kept.set("posse.setup.a", "{not json");
  assert.deepEqual(progress("a"), {});
  kept.set(
    "posse.setup.a",
    JSON.stringify({ name: 7, request: ["x"], pick: "other", waiting: {} }),
  );
  assert.deepEqual(Object.values(progress("a")).filter(Boolean), []);
  kept.set("posse.setup.a", JSON.stringify({ name: "x".repeat(99) }));
  assert.equal(progress("a").name!.length, 40);
  full = true;
  assert.doesNotThrow(() => keepProgress("b", { name: "Full disk" }));
});

// onboarding.mjs sends it in the whole window, past every card.
test("the first request is an ordinary message to the bot", () => {
  const bots = [
    { id: "main", name: "Chief of Staff" },
    { id: "scout", name: "AI Scout" },
  ];
  assert.ok(!propose(firstRequest), "no schedule card");
  assert.ok(!teachingRequest(firstRequest));
  assert.ok(!profileChange(firstRequest));
  assert.ok(!createSpecialist(firstRequest));
  assert.ok(!computerIntent(firstRequest));
  assert.ok(!standalone(firstRequest));
  assert.ok(!delegation(firstRequest, "main", bots));
});
