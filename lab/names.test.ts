import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { nameColors } from "../ui/contrast.ts";
import Formatted from "../ui/formatted.tsx";
import { Mentions, PeopleHere, Written } from "../ui/mentions.tsx";
import { finder, noted, typed, whoWas, type Named } from "../ui/names.ts";

const bots: Named[] = [
  { id: "main", name: "Chief of Staff" },
  { id: "scout", name: "Scout" },
  { id: "two", name: "Scout Two" },
  { id: "rd", name: "R&D (EU)" },
  { id: "zoe", name: "Zoë" },
];
const find = finder(whoWas({}, bots));
const named = (text: string, by = find) =>
  typed(text, by).flatMap((p) => (typeof p === "string" ? [] : [p.bot]));

test("a name is found whole, in any case and next to punctuation", () => {
  assert.deepEqual(named("@Scout, ask (@scout two) and @zoë."), [
    "scout",
    "two",
    "zoe",
  ]);
  assert.deepEqual(named("“@Chief  of\nStaff” or @R&D (EU)'s"), ["main", "rd"]);
  // The words stay exactly as they were.
  const text = "Hi @Scout Two! And @Scout’s notes";
  assert.equal(
    typed(text, find)
      .map((p) => (typeof p === "string" ? p : p.text))
      .join(""),
    text,
  );
});
test("addresses, packages, code, links and other words are left alone", () => {
  for (const text of [
    "mail me@scout.com or x@scout",
    "@scout.com and @scout/tools and @scout-like",
    "@Scouting and @Scout2 and @Scout_x",
    "`@Scout` and `run @Scout now`",
    "```\n@Scout\n```",
    "https://example.test/@Scout and https://example.test/?q=@Scout",
    "Scout without a sign, and @Nobody",
  ])
    assert.deepEqual(named(text), [], text);
});
test("a name two bots share stays text, also inside a longer name", () => {
  const by = finder(whoWas({}, [...bots, { id: "other", name: "scout  two" }]));
  assert.deepEqual(named("@Scout Two and @Scout", by), ["scout"]);
});

const at = (n: number) => new Date(n).toISOString();
test("an old message still means the bot that had the name then", () => {
  const start = 1e12,
    renamed = start + 1e6,
    taken = renamed + 1e6;
  let book = noted({}, bots, start);
  assert.equal(noted(book, bots, start + 5), book, "no news, no new object");
  const later = bots.map((b) =>
    b.id === "scout" ? { ...b, name: "Researcher" } : b,
  );
  book = noted(book, later, renamed);
  // Another bot takes the name that became free.
  const last = later.map((b) => (b.id === "zoe" ? { ...b, name: "Scout" } : b));
  book = noted(book, last, taken);
  const who = (name: string, time: number) =>
    whoWas(book, last, at(time)).get(name);
  assert.equal(who("scout", start + 10), "scout");
  assert.equal(who("scout", taken + 60_000), "zoe");
  assert.equal(who("researcher", taken), "scout");
  assert.equal(who("scout", renamed + 5e5), undefined, "nobody had it then");
  assert.equal(whoWas(book, last).get("scout"), "zoe");
  assert.equal(whoWas(book, last).get("zoë"), undefined);
});
test("a bot made after a message isn’t meant by it, and a removed one is forgotten", () => {
  const made = { id: "new", name: "Ana", created: at(1e12) };
  assert.equal(whoWas({}, [made], at(1e12 - 60_000)).size, 0);
  assert.equal(whoWas({}, [made], at(1e12 + 1)).get("ana"), "new");
  const book = noted({}, [...bots, made], 1);
  assert.equal("new" in noted(book, bots, 2), false);
});

const people = {
  bots: new Map(bots.map((b) => [b.id, { ...b, face: null }])),
  at: () => find,
  open() {},
};
const draw = (what: typeof Formatted | typeof Mentions, text: string) =>
  renderToStaticMarkup(
    createElement(
      PeopleHere.Provider,
      { value: people },
      createElement(
        Written.Provider,
        { value: at(1) },
        createElement(what, { text }),
      ),
    ),
  );
const count = (html: string) => html.match(/role="button"/g)?.length ?? 0;
test("Markdown keeps its links and code, and names become buttons around them", () => {
  const html = draw(
    Formatted,
    "Ask **@Scout** or `@Scout`.\n\n[@Scout](https://example.test/a)\n\n```\n@Scout\n```\n\n| Who |\n| --- |\n| @Zoë |\n\n[x]: https://example.test\n\nme@scout.com",
  );
  assert.equal(count(html), 2);
  assert.match(html, /<strong><span role="button"/);
  assert.match(html, /<code>@Scout<\/code>/);
  assert.match(html, /<a [^>]*>@Scout<\/a>/);
  assert.match(html, /aria-label="Zoë, show profile"/);
  assert.doesNotMatch(html, /bot-name bot=|<bot-name/);
});
test("a message can’t pass off its own markup as a bot", () => {
  const html = draw(Formatted, '<bot-name bot="scout">Scout</bot-name>');
  assert.equal(count(html), 0);
});
test("typed text names bots, and groups without a directory show plain text", () => {
  assert.equal(count(draw(Mentions, "@Scout do this")), 1);
  assert.equal(
    renderToStaticMarkup(createElement(Mentions, { text: "@Scout do this" })),
    "@Scout do this",
  );
});

test("names in a bot’s color read at 4.5:1 on the bubbles of both looks", () => {
  const light = luminance("#f1f1f2"),
    dark = luminance("#242424");
  const steps = ["00", "33", "66", "99", "cc", "ff"];
  for (const r of steps)
    for (const g of steps)
      for (const b of steps) {
        const tones = nameColors("#" + r + g + b);
        if (!tones) {
          assert.ok(r === g && g === b, "only neutrals have no color");
          continue;
        }
        assert.ok((light + 0.05) / (luminance(tones.light) + 0.05) >= 4.5);
        assert.ok((luminance(tones.dark) + 0.05) / (dark + 0.05) >= 4.5);
      }
});
function luminance(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const x = parseInt(hex.slice(i, i + 2), 16) / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
