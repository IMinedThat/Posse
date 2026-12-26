import test from "node:test";
import assert from "node:assert/strict";
import { apps } from "../controller/app-catalog.ts";
import {
  destination,
  judge,
  partRule,
  usual,
  type Rule,
} from "../controller/permission-rules.ts";
const actions = apps.flatMap((a) => a.actions);
const task = actions.find((a) => a.slug === "TODOIST_CREATE_TASK")!;
const rule: Rule = {
  id: "one",
  account: "work",
  subject: task.slug,
  effect: "never",
  box: "project_id",
  value: "ABC",
  expires: new Date(Date.now() + 3600000).toISOString(),
};
const policy = { ...usual, rules: [rule] };
const request = {
  account: "work",
  action: task,
  args: { project_id: "ABC" },
  level: "ask" as const,
};
test("Exceptions require an exact action, destination and account, and expire", () => {
  assert.equal(judge(usual, request).says, "ask");
  assert.equal(judge(policy, request).says, "allow");
  for (const update of [
    { account: "home" },
    { args: {} },
    { args: { project_id: "abc" } },
    { strayed: true },
  ])
    assert.equal(judge(policy, { ...request, ...update }).says, "ask");
  for (const update of [
    { box: null },
    { value: null },
    { expires: "invalid" },
    { expires: "2000-01-01" },
  ])
    assert.equal(
      judge({ ...usual, rules: [{ ...rule, ...update }] }, request).says,
      "ask",
    );
  for (const level of ["off", "read"] as const)
    assert.equal(judge(policy, { ...request, level }).says, "block");
});
test("A broader review or a block wins even for full access", () => {
  const full = { ...request, level: "full" as const };
  for (const mode of ["changes", "everything"] as const)
    for (const use of [full, request])
      assert.equal(judge({ ...policy, mode }, use).says, "ask");
  assert.equal(
    judge({ ...usual, rules: [{ ...rule, effect: "ask", subject: "*" }] }, full)
      .says,
    "ask",
  );
  assert.equal(
    judge({ ...usual, rules: [{ ...rule, effect: "block" }] }, full).says,
    "block",
  );
  const read = { ...full, action: actions.find((a) => !a.write)! };
  assert.equal(judge({ ...usual, mode: "everything" }, read).says, "ask");
  assert.equal(judge({ ...usual, mode: "changes" }, read).says, "allow");
  assert.equal(partRule({ ...usual, mode: "everything" }, "library"), "ask");
});
test("No arbitrary action, outbound message, email or overwrite can skip a prompt through a rule", () => {
  for (const action of [...actions, { ...task, slug: "FUTURE_WRITE" }]) {
    if (!action.write) continue;
    const box = destination(action);
    if (box) {
      assert.match(action.slug, /CREATE_(FOLDER|TASK)$|INSERT_TASK$/);
      continue;
    }
    const forged = { ...rule, subject: action.slug };
    assert.equal(
      judge({ ...usual, rules: [forged] }, { ...request, action }).says,
      "ask",
      action.slug,
    );
  }
});
