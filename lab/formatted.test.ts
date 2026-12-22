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
    "![alt](https://example.org/a.png) [link](https://example.org) <script>alert(1)</script>",
  );
  assert.doesNotMatch(html, /<(script|img|a|link)\b/);
  assert.match(html, /alt/);
});
