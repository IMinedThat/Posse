import assert from "node:assert/strict";
import test from "node:test";
import {
  html,
  links,
  literal,
  looks,
  outgoing,
  parse,
  plain,
  tidy,
  write,
  type Line,
} from "../controller/mail-format.ts";

const seen = (body: string) => html(parse(body));
const div = (inside: string) => `<div>${inside}</div>`;

test("bold in an email is bold, on the card and on its way out", () => {
  const body = "See you **Friday** at _ten_.";
  assert.equal(seen(body), div("See you <b>Friday</b> at <i>ten</i>."));
  assert.deepEqual(outgoing(body), {
    content: `<div dir="auto">${seen(body)}</div>`,
    is_html: true,
  });
  for (const [body, inside] of [
    ["__Friday__", "<b>Friday</b>"],
    ["*Friday*", "<i>Friday</i>"],
    ["***Friday***", "<b><i>Friday</i></b>"],
    ["~~Friday~~ Monday", "<s>Friday</s> Monday"],
    ["**on *Friday* at ten**", "<b>on </b><b><i>Friday</i></b><b> at ten</b>"],
    ["**at *ten***", "<b>at </b><b><i>ten</i></b>"],
    ["*at **ten***", "<i>at </i><b><i>ten</i></b>"],
    ["## Agenda", "<b>Agenda</b>"],
    ["**Price:** 5 € & more", "<b>Price:</b> 5 € &amp; more"],
  ])
    assert.equal(seen(body), div(inside), body);
});

test("an email without formatting goes out exactly as it was written", () => {
  for (const body of [
    "See you at ten.",
    "Hi Ana,\n\nSee you at ten.\n\n\nBest,\nSam\n",
    "Hi Ana,\n\nTen works.\n\n-- \nSam Lee\n+1 555 0100 | Acme",
    "Hi,\n\nTen works.\n\n— Sam",
    "Hi,\n\nTen works.\n\n- Sam",
    "5 * 3 * 2 = 30, 5*3*2 and 2 ** 3",
    "my_file_name and __ and ** and * alone",
    "#1 priority, C# and (see [1])",
    "  two spaces  between  words ",
    "1) first\n2) second",
    "C:\\Projects\\sam and \\\\server\\share",
    'a < b > c & d "e" <b>f</b>',
    "Look: https://example.test/a_b_c?x=*1*&y=2.",
    "| a | b |\n|---|---|\n| 1 | 2 |",
    "```\ncode\n```",
    "![logo](https://example.test/logo.png)",
    "Grüße, 日本語, עברית 🎉",
    "",
  ])
    assert.deepEqual(outgoing(body), { content: body, is_html: false }, body);
});

test("lists keep their numbers, their depth and the lines around them", () => {
  const style = ' style="margin:0;padding-left:24px"';
  assert.equal(
    seen("Bring:\n- tea\n  - green\n- **milk**\n\nBye"),
    div("Bring:") +
      `<ul${style}><li>tea<ul${style}><li>green</li></ul></li><li><b>milk</b></li></ul>` +
      div("<br>") +
      div("Bye"),
  );
  assert.equal(
    seen("1. a\n2. b\n4. c"),
    `<ol${style}><li>a</li><li>b</li></ol><ol start="4"${style}><li>c</li></ol>`,
  );
  assert.equal(
    seen("1. a\n\n2. b"),
    `<ol${style}><li>a</li></ol>${div("<br>")}<ol start="2"${style}><li>b</li></ol>`,
  );
  assert.equal(
    seen("- a\n1. b"),
    `<ul${style}><li>a</li></ul><ol${style}><li>b</li></ol>`,
  );
  assert.equal(plain(parse("• a\n    * b\n3. c")), "- a\n  - b\n3. c");
  // One dash at the end is a name. Two are a list.
  assert.equal(seen("Bye\n- Sam"), div("Bye") + div("- Sam"));
  assert.match(seen("Bye\n- tea\n- milk"), /<ul/);
});

test("a link only goes where the card says, and never hides another address", () => {
  const form = "[the form](https://example.test/f?a=1&b=(2))";
  assert.equal(
    seen(form),
    div('<a href="https://example.test/f?a=1&amp;b=%282%29">the form</a>'),
  );
  assert.deepEqual(links(parse(form)), [
    { text: "the form", href: "https://example.test/f?a=1&b=%282%29" },
  ]);
  assert.equal(
    seen("**https://example.test/a_b**."),
    div(
      '<b><a href="https://example.test/a_b">https://example.test/a_b</a></b>.',
    ),
  );
  // The words name another place, so the real one is written out.
  for (const words of [
    "mybank.test",
    "https://mybank.test",
    "www.mybank.test/x",
  ])
    assert.match(
      plain(parse(`[${words}](https://evil.test/)`)),
      /mybank\.test\S* \(https:\/\/evil\.test\/\)$/,
      words,
    );
  assert.equal(
    seen("[Ana](mailto:ana@example.test)"),
    div('<a href="mailto:ana@example.test">Ana</a>'),
  );
  for (const bad of [
    "[x](javascript:alert(1))",
    "[x](data:text/html,1)",
    '[x](https://a.test/"onclick="1)',
    "[x](file:///etc/passwd)",
    "<img src=x onerror=alert(1)>",
    '<a href="https://evil.test">x</a>',
  ]) {
    const out = seen(bad);
    assert.doesNotMatch(
      out,
      /<img|javascript:[^<]*"|<a [^>]*(?:onclick|file:)/,
      bad,
    );
    assert.doesNotMatch(out, /<[^>]*href="(?!https:)/, bad);
  }
});

test("what someone writes on the card is kept as they see it", () => {
  const line = (text: string) => [
    { kind: "text" as const, level: 0, parts: [{ text }] },
  ];
  // Typed signs are characters. They only count as formatting from a bot.
  for (const text of [
    "**Friday**",
    "*a* _b_ ~~c~~",
    "[x](https://example.test)",
    "- not a list",
    "* not a list",
    "1. not a list",
    "# not a title",
    "\\*",
    "https://example.test/*a*",
    "plain",
    "   indented",
  ]) {
    assert.equal(plain(parse(write(line(text)))), text);
    assert.deepEqual(outgoing(literal(text)), {
      content: text,
      is_html: false,
    });
  }
  // A single item someone made themselves stays a list at the end.
  const list = parse("Bring:\n* tea");
  assert.deepEqual(parse(write(list)), list);

  // Any mix of them comes back the same.
  let seed = 7;
  const pick = <T>(all: T[]) =>
    all[(seed = (seed * 48271) % 2147483647) % all.length];
  const words = ["a", "Friday", "x*y", "_", "**", " ", "b c", "[z]", "5", "-"];
  words.push("~~", "e ", " f", "#", "1.", "!");
  // Where a space ends up doesn't matter. All of the rest does.
  const looks = (l: Line[]) =>
    l.map((x) => [
      x.kind,
      tidy(x.parts).flatMap(({ text, ...marks }) =>
        [...text].flatMap((c) =>
          /\s/.test(c) ? [] : c + JSON.stringify(Object.entries(marks).sort()),
        ),
      ),
    ]);
  for (let n = 0; n < 4000; n++) {
    const lines = Array.from({ length: 1 + (n % 4) }, () => {
      const kind = pick(["text", "text", "bullet", "number"] as const);
      return {
        kind,
        level: 0,
        ...(kind === "number" && { number: pick([1, 2, 9]) }),
        parts: Array.from({ length: pick([0, 1, 2, 3]) }, () => ({
          text: pick(words),
          ...(pick([true, false, false]) && { bold: true as const }),
          ...(pick([true, false, false]) && { italic: true as const }),
          ...(pick([true, false, false]) && { strike: true as const }),
          ...(pick([true, false, false, false]) && {
            href: "https://example.test/f",
          }),
        })),
      };
    });
    const once = write(lines);
    // No word is ever lost, and writing it down again changes nothing.
    const letters = (text: string) => text.replace(/\s+/g, "");
    const said = (l: typeof lines) =>
      letters(l.map((x) => x.parts.map((p) => p.text).join("")).join("\n"));
    assert.equal(said(parse(once) as typeof lines), said(lines), once);
    assert.deepEqual(looks(parse(once)), looks(lines), once);
    assert.equal(html(parse(write(parse(once)))), html(parse(once)), once);
  }
});

test("formatting inside a word, a list and a link is kept", () => {
  const read = (parts: Line["parts"], kind: Line["kind"] = "text") =>
    html(parse(write([{ kind, level: 0, parts }])));
  assert.equal(
    read([{ text: "Fri" }, { text: "da", italic: true }, { text: "y" }]),
    div("Fri<i>da</i>y"),
  );
  assert.equal(
    read([
      { text: "a", strike: true },
      { text: "b", strike: true, bold: true },
      { text: "c" },
    ]),
    div("<s>a</s><b><s>b</s></b>c"),
  );
  const href = "https://example.test/f";
  assert.equal(
    read([
      { text: "Look!" },
      { text: "the [new] form ", href },
      { text: "ok" },
    ]),
    div(`Look!<a href="${href}">the [new] form</a> ok`),
  );
  // Nobody ever gets what keeps those apart.
  const body = write([
    {
      kind: "text",
      level: 0,
      parts: [{ text: "Fri" }, { text: "da", italic: true }, { text: "y" }],
    },
  ]);
  assert.doesNotMatch(outgoing(body).content, /\u2060/);
  // What is struck out doesn't read as if it still counted.
  assert.equal(plain(parse("At ~~ten~~ nine")), "At ~~ten~~ nine");
  // A bot's own maths stays maths.
  assert.equal(seen("length*width*height"), div("length*width*height"));
});

test("a bot hears what its email really looks like", () => {
  assert.match(looks("See you Friday."), /plain text, without any formatting/);
  assert.match(looks("See you **Friday**."), /bold: “Friday”\. Never say/);
  assert.match(
    looks("- a\n- b\n\n[c](https://d.test)"),
    /items: 2; links.*: 1/,
  );
  assert.match(looks("~~Friday~~ Monday"), /struck through: “Friday”/);
  assert.match(looks("| a | b |"), /can’t have a table here/);
  assert.match(looks("<b>Friday</b>"), /without any formatting.*HTML tags/);
});

test("a long email full of signs doesn't hold anything up", () => {
  const start = performance.now();
  for (const bit of [
    "*a ",
    "**a ",
    "[a](",
    "_a",
    "~~a ",
    "https://a.b/ *",
    "\\*",
    "- a\n",
  ])
    write(parse(bit.repeat(16000 / bit.length)));
  assert.ok(performance.now() - start < 3000);
});
