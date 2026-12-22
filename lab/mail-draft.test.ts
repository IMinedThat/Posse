import assert from "node:assert/strict";
import test from "node:test";
import { mailDraft } from "../ui/mail-draft.tsx";
test("unsent drafts bind recipient, reject extra headers and encode only the reviewed text", () => {
  const eml = mailDraft("alex@example.test", "Test", "Ä\nBcc: extra");
  assert.match(eml, /^X-Unsent: 1\r\nTo: alex@example.test/);
  assert.equal(
    Buffer.from(eml.split("\r\n\r\n")[1], "base64").toString(),
    "Ä\nBcc: extra",
  );
  assert.throws(() =>
    mailDraft("a@example.test", "Test\nBcc: b@example.test", "hello"),
  );
});
