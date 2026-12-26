import { test } from "node:test";
import assert from "node:assert/strict";
import {
  holds,
  needle,
  onward,
  spots,
  type Piece,
  type Spot,
} from "../ui/find.ts";

const at = (texts: [string, unknown?][], query: string) => {
  const pieces = texts.map(([text, block = 1]) => ({ text, block }));
  return spots(pieces, query).map(({ from, to }) =>
    from[0] === to[0]
      ? texts[from[0]][0].slice(from[1], to[1])
      : [
          texts[from[0]][0].slice(from[1]),
          ...texts.slice(from[0] + 1, to[0]).map(([t]) => t),
          texts[to[0]][0].slice(0, to[1]),
        ].join("|"),
  );
};
test("every occurrence is found, wherever it stands", () => {
  const long = "word ".repeat(5000);
  assert.deepEqual(at([["Lamp, lamp and LAMP"]], "lamp"), [
    "Lamp",
    "lamp",
    "LAMP",
  ]);
  const [spot] = spots([{ text: long + "the end", block: 1 }], "the end");
  assert.deepEqual(spot, {
    from: [0, long.length],
    to: [0, long.length + 7],
  });
  assert.deepEqual(at([["aaaa"]], "aa"), ["aa", "aa"]);
  assert.deepEqual(at([["a.b"]], ".*"), []);
  assert.deepEqual(at([["anything"]], "  "), []);
});
test("words join across bold parts but not across paragraphs", () => {
  assert.deepEqual(at([["a "], ["copper"], [" lantern."]], "copper lantern"), [
    "copper| lantern",
  ]);
  assert.deepEqual(
    at(
      [
        ["ends in copper", 1],
        ["lantern starts", 2],
      ],
      "copper lantern",
    ),
    [],
  );
  assert.deepEqual(at([["copper\n   lantern"]], " Copper  lantern "), [
    "copper\n   lantern",
  ]);
});
test("letters that change their length keep the marks in place", () => {
  assert.deepEqual(at([["İİ lamp 👩‍🚀 lamp"]], "lamp"), ["lamp", "lamp"]);
  assert.deepEqual(at([["ΟΔΟΣ and οδός"]], "οδος"), ["ΟΔΟΣ"]);
});
test("a message counts with or without its Markdown", () => {
  assert(holds("a **copper** lantern", "copper lantern"));
  assert(holds("total_sum is 4", "total_sum"));
  assert(!holds("copper", "lantern"));
  assert(!holds("anything", " "));
});
test("next and previous go through every message and around", () => {
  const runs = ["a", "b"];
  const go = (run: string, at: number, total: number, by: 1 | -1) =>
    onward({ run, at, total }, by, runs);
  assert.deepEqual(go("a", 0, 2, 1), { run: "a", at: 1 });
  assert.deepEqual(go("a", 1, 2, 1), { run: "b", at: 0 });
  assert.deepEqual(go("b", 0, 1, 1), { run: "a", at: 0 });
  assert.deepEqual(go("a", 0, 2, -1), { run: "b", at: -1 });
  assert.deepEqual(go("b", 0, 1, -1), { run: "a", at: -1 });
  // A group shows one message at a time.
  assert.deepEqual(onward({ run: "x", at: 1, total: 2 }, 1, []), {
    run: "x",
    at: 0,
  });
});

// A deliberately simple reference, tracking each normalized UTF-16 unit.
function reference(pieces: Piece[], query: string) {
  const words = needle(query);
  if (!words) return [];
  let text = "";
  const offsets: Spot[] = [];
  for (const [p, piece] of pieces.entries()) {
    if (p && piece.block !== pieces[p - 1].block) {
      text += "\0";
      offsets.push({ from: [p, 0], to: [p, 0] });
    }
    let i = 0;
    for (const sign of piece.text) {
      const end = i + sign.length;
      const plain = /\s/.test(sign)
        ? " "
        : sign.toLowerCase().replaceAll("ς", "σ");
      if (plain !== " " || !text.endsWith(" ")) {
        text += plain;
        for (let j = 0; j < plain.length; j++)
          offsets.push({ from: [p, i], to: [p, end] });
      }
      i = end;
    }
  }
  const matches: Spot[] = [];
  for (
    let i = text.indexOf(words);
    i >= 0;
    i = text.indexOf(words, i + words.length)
  )
    matches.push({
      from: offsets[i].from,
      to: offsets[i + words.length - 1].to,
    });
  return matches;
}

test("span offsets agree with individual characters across splits and blocks", () => {
  const other = {};
  for (const text of [
    "  A\n\t  B  a\u00a0b A  B ",
    "a İİ\u0307 Σς ΟΣ İ  X",
    "a 👩‍🚀  𐐀 Ａ \ud800a\udc00",
    "aaa\0A   a\ufeffa\r\na",
  ]) {
    for (let i = 0; i <= text.length; i++) {
      for (const block of [1, other]) {
        const pieces = [
          { text: text.slice(0, i), block: 1 },
          { text: "", block },
          { text: text.slice(i), block },
        ];
        for (const query of [
          "a",
          "aa",
          "a b",
          "a a",
          "i",
          "\u0307",
          "i\u0307",
          "σ",
          "ΟΣ",
          "x",
          "👩‍🚀",
          "\ud83d",
          "\udc69",
          "𐐨",
          "\0",
          " ",
          text,
        ])
          assert.deepEqual(
            spots(pieces, query),
            reference(pieces, query),
            JSON.stringify({ pieces, query }),
          );
      }
    }
  }
});
