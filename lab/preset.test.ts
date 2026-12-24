import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePreset, profileChange } from "../controller/preset.ts";
test("template reads documented fields only and rejects recognizable credentials", () => {
  const preset = parsePreset(
    JSON.stringify({
      name: "Planner",
      systemPrompt: "Organize",
      session: "private",
      cookies: "private",
      skills: [{ name: "Sort", steps: "Read", token: "private" }],
      capabilities: ["calendar"],
    }),
    "bot.json",
  );
  assert.ok(!JSON.stringify(preset).includes("private"));
  assert.equal(preset.instructions, "Organize");
  assert.deepEqual(preset.skills, [{ name: "Sort", steps: "Read" }]);
  assert.throws(() => parsePreset("api_key=private", "Planner.md"));
  assert.equal(parsePreset("Organize", "Planner.md").name, "Planner");
});
test("profile changes require direct requests", () => {
  assert.equal(profileChange("How do I rename yourself to Scout?"), undefined);
  assert.deepEqual(profileChange("Change your role to Writer"), {
    role_label: "Writer",
  });
});
test("flat portrait IDs round-trip through templates alongside earlier choices", () => {
  const read = (avatar: number) =>
    parsePreset(JSON.stringify({ name: "Example", avatar }), "bot.json").avatar;
  for (let id = 0; id <= 26; id++) {
    if ([3, 4, 5].includes(id))
      assert.throws(() => read(id), /Invalid portrait/);
    else assert.equal(read(id), id);
  }
  assert.throws(() => read(27), /Invalid portrait/);
});
