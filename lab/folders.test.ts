import test from "node:test";
import assert from "node:assert/strict";
import { allowedFile } from "../ui/folder.tsx";
test("local folder excludes hidden, traversal, secrets and binary entries", () => {
  for (const bad of [
    "repo/.git/config.json",
    "repo/../notes.txt",
    "/path.txt",
    "repo/.env.txt",
    "repo/credentials.json",
    "repo/app.exe",
    "repo/node_modules/a.txt",
    "repo/..\\path.txt",
  ])
    assert.equal(allowedFile(bad), false, bad);
  assert.equal(allowedFile("repo/notes/test.md"), true);
});
