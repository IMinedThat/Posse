import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement, Fragment, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown, { type Options } from "react-markdown";
import remarkGfm from "remark-gfm";
import { growing } from "../ui/growing.ts";

const options: Options = { remarkPlugins: [remarkGfm] };
const html = (nodes: ReactNode[]) =>
  renderToStaticMarkup(createElement(Fragment, null, nodes));
const whole = (text: string) =>
  renderToStaticMarkup(createElement(Markdown, { ...options, children: text }));
// Repeatable, so a failure can be looked at again.
function dice(seed: number) {
  return (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return Math.floor((seed / 0x80000000) * n);
  };
}
function grows(text: string, cut: (n: number) => number, most: number) {
  const read = growing(options);
  for (let end = 0; end < text.length;) {
    end = Math.min(text.length, end + 1 + cut(most));
    const now = text.slice(0, end);
    assert.equal(html(read(now)), whole(now), JSON.stringify(now));
  }
}
const pieces = [
  "Some **bold** words",
  "and *more*",
  "- one",
  "- two\n  still two",
  "  - deeper",
  "* other",
  "1. first",
  "2. second",
  "2",
  "7) seven",
  "    indented",
  "\tindented",
  "> quoted",
  "> - in a quote",
  "lazy",
  "```js",
  "```",
  "~~~",
  "  ```",
  "# Title",
  "===",
  "---",
  "***",
  "| a | b |\n|---|---|\n| 1 | 2 |",
  "| a | b |",
  "|---|---|",
  "<div>",
  "</div>",
  "<!-- note",
  "-->",
  "<script>",
  "</script>",
  "<b>x</b>",
  "[named]",
  "[named][]",
  "[link](https://example.org)",
  "https://example.org/a_b",
  "- [x] done",
  "a\\",
  "two  ",
  "`code",
  "**open",
  "x[1]: y",
  "é 😀",
  "\u00a0",
];
const rare = [
  "[named]: https://example.org",
  "> [named]: https://example.org",
  "[^1]",
  "[^1]: a note",
];
const breaks = ["\n", "\n", "\n\n", "\n\n", "\n\n\n", "\n \n", "\r\n\r\n", " "];
test("a growing reply always looks like the whole text", () => {
  for (let seed = 1; seed <= 120; seed++) {
    const roll = dice(seed);
    let text = "";
    for (let i = 0; i < 14; i++) {
      const from = seed % 4 === 0 && !roll(5) ? rare : pieces;
      text += from[roll(from.length)] + breaks[roll(breaks.length)];
    }
    grows(text, roll, seed % 2 ? 4 : 30);
  }
});
test("a link that is explained later still becomes one", () => {
  const read = growing(options);
  read("See [this].\n\nMore words.\n\nAnd more.\n");
  assert.match(
    html(
      read("See [this].\n\nMore words.\n\nAnd more.\n\n[this]: https://a.b"),
    ),
    /<a href="https:\/\/a\.b">this<\/a>/,
  );
});
test("finished blocks are kept and never drawn again", () => {
  const read = growing(options);
  const first = read("One.\n\n- a\n- b\n\nTwo **bold**.\n\nThree");
  const next = read("One.\n\n- a\n- b\n\nTwo **bold**.\n\nThree and four");
  const blocks = (nodes: ReactNode[]) => nodes.filter(isValidElement);
  assert.equal(blocks(next).length, 4);
  for (const i of [0, 1]) assert.equal(blocks(next)[i], blocks(first)[i]);
  // The one that is still being written keeps its place on the page.
  assert.deepEqual(
    blocks(next).map((e) => e.key),
    blocks(first).map((e) => e.key),
  );
});
const table = "| Name | Note |\n| --- | --- |\n| [item] | [^a] |";
test("a blank line finishes a table before the next line is complete", () => {
  const read = growing(options);
  const start = table + "\n\n";
  const first = read(start + "C");
  assert.match(html(first), /^<table>/);
  for (const tail of ["Conclusion", "2", "2. next", "    code", "| a |"]) {
    const next = read(start + tail);
    assert.equal(html(next), whole(start + tail));
    assert.equal(next[0], first[0]);
  }
});
test("edits and later definitions can still change a table", () => {
  const read = growing(options);
  for (const text of [
    table + "\n\nSee",
    table + "\n\n",
    table + "\n\n  ",
    table + "\n\n\ufeffSee",
    table + "\n| more | rows |",
    table + "\n\nSee",
    table.replace("Name", "Title") + "\n\nSee",
    table + "\n\nSee",
    table + "\n\n[item]: https://example.org",
    table + "\n\nSee",
    table + "\n\n[^a]: a note",
    table + "\n\nSee",
  ])
    assert.equal(html(read(text)), whole(text), JSON.stringify(text));
});
test("table boundaries agree with a full read at every split", () => {
  for (const text of [
    table + "\nmore\n| one | two |\n\nConclusion",
    table + "\r\n \t\r\n  " + table + "\n\n    code\n    more",
    table + "\n\n2. first\n\n3. next\n\n- nested\n  - item",
    table + "\n\n```md\n" + table + "\n\nmore\n```",
    table + "\n\n[item]: https://example.org\n\n[^a]: a note",
  ])
    grows(text, () => 0, 1);
});
test("another text starts over", () => {
  const read = growing(options);
  for (const text of [
    "One.\n\nTwo.\n\nThree.\n",
    "Else.\n\nTwo.\n\nThree.\n",
    "One",
    "",
    "[a]\n\n[a]: https://a.b\n\nx",
    "[a]\n\nx",
  ])
    assert.equal(html(read(text)), whole(text));
});
test("the work for a long reply stays small", () => {
  let read = 0;
  const count =
    () =>
    (tree: { children: { position?: { end: { offset?: number } } }[] }) => {
      read += tree.children.at(-1)?.position?.end.offset ?? 0;
    };
  const grow = growing({ remarkPlugins: [remarkGfm, count] });
  const text = "Several **plain** words and `code` to read.\n\n".repeat(450);
  let steps = 0;
  for (let end = 0; end < text.length; end += 40, steps++)
    grow(text.slice(0, end));
  // Reading it all each time would be about 10,000 characters a step.
  assert.ok(read > 0, "Expected measured parser work");
  assert.ok(read / steps < 200, `${read / steps} characters a step`);
});
