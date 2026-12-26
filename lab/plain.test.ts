import { test } from "node:test";
import assert from "node:assert/strict";
import { plain } from "../ui/plain.ts";

const says = (source: string, expected: string) =>
  assert.equal(plain(source), expected, JSON.stringify(source));

test("a table keeps its rows and numbers and loses its lines", () => {
  says(
    "**Project Finch**\n\n| Item | Kits |\n|---|---:|\n| Nia | 7 |\n| Bo | 4 |\n\nWhat is the delivery date?",
    "Project Finch · Nia 7 · Bo 4 · What is the delivery date?",
  );
  says(
    "| Team | Kits | Reserved |\n| :--- | ---: | :-: |\n| Nia | 7 | 3 |\n| Bo | | 0 |",
    "Nia: Kits 7, Reserved 3 · Bo: Reserved 0",
  );
  // Without the outer lines.
  says("Item | Count\n--- | ---\nOrders | 1,204", "Orders 1,204");
  says("| A \\| B | `x` |\n|---|---|\n| 1 \\| 2 | 3 |", "1 | 2 3");
});
test("a text cut off anywhere never shows its marks", () => {
  const text =
    "## Weekly numbers\n\n**Up 12%** and _calm_\n\n| Item | Count |\n|:---|---:|\n| Orders | 1,204 |\n| Refunds | 3.5% |\n\n- [x] Send **3 of 5** letters\n- Ask [Ana](https://example.com/a_b) for `total_sum`";
  assert.equal(plain("Two things:\n\n-"), "Two things:");
  for (let n = 1; n <= text.length; n++) {
    const said = plain(text.slice(0, n));
    // The first signs alone are all there is to say so far.
    // A link without its address yet could just as well be “[sic]”.
    if (n > 4 && !said.endsWith("[Ana]"))
      assert.doesNotMatch(said, /[|`\[\]]|\*|#|:?-{2,}|\bhttps?:/, said);
  }
  says(
    text,
    "Weekly numbers · Up 12% and calm · Orders 1,204 · Refunds 3.5% · ✓ Send 3 of 5 letters · Ask Ana for total_sum",
  );
  says("Here is **Project Fin", "Here is Project Fin");
  says("See [the paper](https://example.org/lo", "See the paper");
  says("See [the pap", "See the pap");
});
test("numbers, signs and names that only look like Markdown stay", () => {
  for (const same of [
    "$48,200.50 is 3.5% of 1,377,142",
    "5*3*2 = 30 and 2 * 4 = 8",
    "-5 degrees at 10:30",
    "#1 of 12 in C#",
    "Open total_sum_2026 and my_file.md",
    "a < b > c & d",
    "Tea | coffee, your choice",
    "1. Boil 2 eggs",
    "~40 people, 50~60 seats",
    "Where are the 7 kits?",
    "[sic] and (2) notes",
    "Größe 42 · 12°C 🎉",
  ])
    says(same, same);
  says("\\*not bold\\* and \\# 3", "*not bold* and # 3");
  says("Call `a | b` or `**x**`", "Call a | b or **x**");
});
test("headings, lists, quotes and lines read as sentences", () => {
  says(
    "# Plan #\nStart Monday.\nEnd Friday.",
    "Plan · Start Monday. End Friday.",
  );
  says("Done:\n- one\n* two\n+ three", "Done: one · two · three");
  says(
    "1. Boil 2 eggs\n2. Wait 7 minutes",
    "1. Boil 2 eggs · 2. Wait 7 minutes",
  );
  says("> Earlier words\n\nWhy?", "Earlier words · Why?");
  says("Title\n=====\n\nText\n\n---\n\nMore", "Title · Text · More");
  says("***both*** ~~old~~ __new__ *yes*", "both old new yes");
  says(
    "![A chart](x.png) of 3 bars<br>and 2 lines",
    "A chart of 3 bars and 2 lines",
  );
  says("<https://example.org/a_b_c>", "https://example.org/a_b_c");
  says("Fact.[^1]", "Fact.");
});
test("code keeps its words and a chart isn't read out", () => {
  says(
    "Run:\n```sh\nnpm test -- --all\n```\nThen go.",
    "Run: npm test -- --all · Then go.",
  );
  says(
    '```chart\n[{"label":"A","value":3}]\n```\nA leads.',
    "Chart · A leads.",
  );
  says('```chart\n[{"label":"A"', "Chart");
});
test("a long message is short and an odd one is never empty", () => {
  const long = plain("word ".repeat(5000));
  assert.ok(long.length <= 161 && long.endsWith("word…"));
  assert.ok(plain("x".repeat(9000)).length <= 161);
  says("", "");
  says("---", "---");
  says("\u00000\u0000 kept", "0 kept");
});
test("hostile text takes no time", () => {
  for (const part of ["*a", "[", "`", "|", "_a ", "](", "~~", "<", "\\"]) {
    const began = performance.now();
    plain(part.repeat(100000));
    assert.ok(performance.now() - began < 200, part);
  }
});
test("a quote can ask for all of it", () => {
  const long = "**Bold** words and `code`. ".repeat(60).trim();
  assert(plain(long).length <= 161);
  const all = plain(long, Infinity);
  assert(!/[*`…]/.test(all));
  assert.equal(all, "Bold words and code. ".repeat(60).trim());
  assert(plain(long, 400).length > 160);
});
