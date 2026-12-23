import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Formatted from "../ui/formatted.tsx";
const render = (text: string) =>
  renderToStaticMarkup(createElement(Formatted, { text }));
test("chat formats code, emphasis and tables", () => {
  const html = render(
    "**Answer** and `code`\n\n| Key | Value |\n| --- | --- |\n| Location | Paris |",
  );
  assert.match(html, /<strong>Answer<\/strong>/);
  assert.match(html, /<code>code<\/code>/);
  assert.match(html, /<td>Paris<\/td>/);
});
test("model output cannot embed resources or navigate the desktop", () => {
  const html = render(
    "![alt](https://example.org/a.png) <script>alert(1)</script> [a](javascript:alert(1)) [b](file:///etc/passwd) [c](/clear) [d](posse:message/1)",
  );
  assert.doesNotMatch(html, /<(script|img|a|link)\b/);
  assert.doesNotMatch(html, /href=/);
  assert.match(html, /alt/);
});
test("a link opens outside the window and says where it goes", () => {
  const link = render("[the paper](https://example.org/x)");
  assert.match(link, /<a [^>]*href="https:\/\/example\.org\/x"/);
  // Never in this window, and never with a way back to it.
  assert.match(link, /target="_blank"/);
  assert.match(link, /rel="noopener noreferrer"/);
  assert.match(link, />the paper<\/a>/);
  assert.match(
    render("[mybank.com](https://evil.example/login)"),
    /mybank\.com \(evil\.example\)<\/a>/,
  );
  assert.match(
    render("[example.org](https://www.example.org/a)"),
    />example\.org<\/a>/,
  );
});
