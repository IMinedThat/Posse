import test from "node:test";
import assert from "node:assert/strict";
import { changes, inputs, procedure } from "../ui/procedure.ts";
test("Taught inputs are required, repeated literally, never recursively interpreted", () => {
  const task = {
    name: "Report",
    version: 2,
    steps: "{{date}}: {{date}} {{constructor}} {{not valid}}",
  };
  assert.deepEqual(inputs(task.steps), ["date", "constructor"]);
  assert.equal(procedure(task, new Map([["date", "   "]])), undefined);
  assert.ok(
    procedure(
      task,
      new Map([
        ["date", "$&"],
        ["constructor", "{{date}}"],
      ]),
    )?.endsWith("Report · v2\n$&: $& {{date}} {{not valid}}"),
  );
});
test("A change preview reconstructs both revisions", () => {
  for (const [a, b] of [
    ["aaa", "aaaa"],
    ["a", ""],
    ["", "a"],
    ["a", "a"],
    ["A\nOLD\nB", "A\nNEW\nB"],
  ]) {
    const { prefix, added, removed, suffix } = changes(a, b);
    assert.equal(prefix + removed + suffix, a);
    assert.equal(prefix + added + suffix, b);
  }
});
import { readSkill, findSkills } from "../ui/procedure.ts";
test("instruction bundles accept one plain manifest and reject paths and scripts", () => {
  const content =
    "---\nname: Weekly\ndescription: Report\n---\nExport {{date}}";
  const bundle = (path: string) =>
    JSON.stringify({ version: 1, files: [{ path, content }] });
  assert.deepEqual(readSkill(bundle("SKILL.md"), "weekly.json"), {
    name: "Weekly",
    steps: "Export {{date}}",
  });
  assert.throws(() => readSkill(bundle("../SKILL.md"), "weekly.json"));
  assert.throws(() => readSkill("sudo launch something", "SKILL.md"));
  assert.throws(() => readSkill("---\nrequires: script\n---\nRun", "SKILL.md"));
});
test("lookup uses newest descriptions, exact name first and leaves ties unresolved", () => {
  const tasks = [
    { id: "1", name: "A", steps: "Review weekly totals" },
    { id: "1", name: "A", steps: "Read old balance" },
    { id: "2", name: "B", steps: "Review yearly totals" },
  ];
  assert.equal(findSkills(tasks, "old balance").length, 0);
  assert.equal(findSkills(tasks, "review totals").length, 2);
  assert.equal(findSkills(tasks, "yearly totals")[0].id, "2");
});
import { bundleSkill } from "../ui/procedure.ts";
import { checkRequirements } from "../controller/procedure-check.ts";
test("Portable task declares access without bundling accounts or accepting hidden commands", () => {
  const task = {
    name: "Report",
    version: 4,
    steps:
      "Requires: Workspace clock\nExample: Friday\nCheck {{date}}. Stop before export.",
  };
  const bundle = bundleSkill(task);
  const load = (b: unknown) => readSkill(JSON.stringify(b), "report.json");
  assert.deepEqual(load(bundle), {
    name: task.name,
    steps: task.steps,
    origin: 4,
  });
  assert.throws(() =>
    load({ ...bundle, manifest: { ...bundle.manifest, requires: [] } }),
  );
  assert.throws(() =>
    load({ ...bundle, files: [{ ...bundle.files[0], script: "run.sh" }] }),
  );
  assert.throws(() => bundleSkill({ ...task, steps: "password=fixture" }));
  assert.throws(() =>
    bundleSkill({ ...task, steps: "Requires: https://unreviewed.invalid" }),
  );
  for (const available of [[], ["Workspace clock", "Workspace clock"]])
    assert.equal(checkRequirements(task.steps, available)[0].ready, false);
  assert.equal(
    checkRequirements(task.steps, ["Workspace clock"])[0].ready,
    true,
  );
});
