import test from "node:test";
import assert from "node:assert/strict";
import { googleRead } from "../controller/google-read.ts";
import { official } from "../controller/official.ts";
import { words } from "../controller/remote.ts";
const app = (name: string) => official.find((e) => e.name === name)!;
test("Gmail separates search metadata from plain text and skips attachments", async () => {
  const gmail = googleRead(app("Gmail"), async (path, params) => {
    if (!path) return { messages: [{ id: "123" }] };
    assert.equal(path, "/123");
    return {
      payload: {
        headers: [
          { name: "Subject", value: "Project" },
          { name: "Private", value: "Hidden" },
        ],
        parts: ["", "attachment"].map((filename) => ({
          mimeType: "text/plain",
          filename,
          body: {
            data: Buffer.from(filename || "hello").toString("base64url"),
          },
        })),
      },
      snippet: params?.format,
    };
  });
  const result = words(
    await gmail.call("search_messages", { query: "project" }),
  );
  assert.match(result, /Project/);
  assert.doesNotMatch(result, /Hidden|hello/);
  assert.equal(
    words(await gmail.call("read_message", { messageId: "123" })),
    "hello",
  );
  await assert.rejects(
    gmail.call("read_message", { messageId: "../other" }),
    /ID/,
  );
  await assert.rejects(gmail.call("send", {}));
});
test("fixed Workspace actions validate inputs and encode paths and search terms", async () => {
  const read = (name: string) =>
    googleRead(app("Google " + name), async (path, params) => ({
      path,
      params,
    }));
  const drive = JSON.parse(
    words(await read("Drive").call("list_files", { name: "a'b" })),
  );
  assert.equal(drive.params.q, "trashed = false and name contains 'a\\'b'");
  const cells = JSON.parse(
    words(
      await read("Sheets").call("read_cells", {
        spreadsheetId: "abc",
        range: "A1:B3",
      }),
    ),
  );
  assert.equal(cells.path, "/abc/values/A1%3AB3");
  await assert.rejects(
    read("Sheets").call("read_cells", { spreadsheetId: "abc", range: ".." }),
  );
  await assert.rejects(
    read("Drive").call("list_files", { url: "https://other.test" }),
  );
  assert.match(
    words(await read("Calendar").call("list_events", {})),
    /timeMin/,
  );
  const get = async () => ({
    title: "Title",
    tabs: [{ body: { textRun: { content: "Words" } } }],
    slides: [{ pageElements: [{ textRun: { content: "Heading" } }] }],
  });
  assert.match(
    words(
      await googleRead(app("Google Docs"), get).call("read_document", {
        documentId: "abc",
      }),
    ),
    /Words/,
  );
  assert.match(
    words(
      await googleRead(app("Google Slides"), get).call("read_presentation", {
        presentationId: "abc",
      }),
    ),
    /Heading/,
  );
});
