// Finds the words someone searched for inside a message, as the page shows
// them. The search itself reads the Markdown, so both ways of looking are here.
const gap = "\u0000";
// Two small forms of one Greek letter depend on where it stands in a word.
const small = (text: string) => text.toLowerCase().replaceAll("ς", "σ");
export const needle = (query: string) =>
  small(query.trim().replace(/\s+/g, " "));

// Whether a message may hold it, before it is on the page.
export function holds(source: string, query: string) {
  const words = needle(query);
  if (!words) return false;
  const text = needle(source);
  return (
    text.includes(words) ||
    // Marks in the middle of the words are not there to read.
    text.replace(/[*_~`]/g, "").includes(words)
  );
}

export type Piece = { text: string; block: unknown };
export type Spot = { from: [number, number]; to: [number, number] };
// Every place the words appear in pieces of text that read on from each other.
// Pieces from different blocks never join into one match.
export function spots(pieces: Piece[], query: string): Spot[] {
  const words = needle(query);
  if (!words) return [];
  // Ordinary text shares one offset per piece. A sign that spans several
  // UTF-16 units (or expands in lower case) has fixed bounds for all of them.
  const spans: { at: number; piece: number; start: number; end?: number }[] =
    [];
  let text = "",
    space = false;
  function append(value: string, piece: number, start: number, end?: number) {
    spans.push({ at: text.length, piece, start, end });
    text += value;
    space = value.endsWith(" ");
  }
  for (const [p, piece] of pieces.entries()) {
    if (p && piece.block !== pieces[p - 1].block) append(gap, p, 0, 0);
    const source = piece.text.replace(/[^\S ]/g, " ");
    let run = space ? source.length - source.trimStart().length : 0;
    if (run === source.length) continue;

    // Split around collapsed spaces and surrogate pairs. If lowercasing
    // expands a letter (e.g. İ), map each non-ASCII sign separately.
    const lower = small(source);
    const expands = lower.length !== source.length;
    const split = expands
      ? / {2,}|[^\x00-\x7f]/gu
      : / {2,}|[\u{10000}-\u{10ffff}]/gu;
    split.lastIndex = run;
    const slice = (from: number, to?: number) =>
      expands ? small(source.slice(from, to)) : lower.slice(from, to);
    for (const match of source.matchAll(split)) {
      const i = match.index;
      if (i > run) append(slice(run, i), p, run);
      const sign = match[0];
      run = i + sign.length;
      if (sign[0] === " ") append(" ", p, i, i + 1);
      else append(small(sign), p, i, run);
    }
    if (run < source.length) append(slice(run), p, run);
  }

  // Matches and their endpoints arrive in order, so walk the spans just once.
  let index = 0;
  function position(n: number, last: boolean): [number, number] {
    while (index + 1 < spans.length && spans[index + 1].at <= n) index++;
    const { piece, at, start, end } = spans[index];
    if (end !== undefined) return [piece, last ? end : start];
    return [piece, start + n - at + (last ? 1 : 0)];
  }
  const found: Spot[] = [];
  for (
    let n = text.indexOf(words);
    n >= 0;
    n = text.indexOf(words, n + words.length)
  ) {
    found.push({
      from: position(n, false),
      to: position(n + words.length - 1, true),
    });
  }
  return found;
}

// The next match, or the message to look for one in when this one has no more.
// It goes around at both ends.
export function onward(
  { at, total, run }: { at: number; total: number; run: string },
  by: 1 | -1,
  runs: string[],
): { run: string; at: number } {
  if (at + by >= 0 && at + by < total) return { run, at: at + by };
  const here = runs.indexOf(run);
  const next = here < 0 ? run : runs[(here + by + runs.length) % runs.length];
  // Minus one is the last one there, however many there are.
  return { run: next, at: by > 0 ? 0 : -1 };
}

const blocks =
  "p, li, td, th, pre, h1, h2, h3, h4, h5, h6, blockquote, .sent-quote, .mine, .reply";
// What was said, without the buttons and labels around it.
function said(turn: HTMLElement) {
  // In a group, the question sits above the answers and belongs to all of them.
  const asked = turn.closest(".round")?.querySelector(":scope > .mine");
  return [...(asked ? [asked] : []), ...turn.querySelectorAll(".mine, .reply")];
}
export function ranges(turn: HTMLElement, query: string): Range[] {
  const nodes: Text[] = [];
  for (const part of said(turn)) {
    const walk = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode())
      if (!node.parentElement!.closest("button, svg, .command-type"))
        nodes.push(node as Text);
  }
  return spots(
    nodes.map((node) => ({
      text: node.data,
      block: node.parentElement!.closest(blocks),
    })),
    query,
  ).map(({ from, to }) => {
    const range = document.createRange();
    range.setStart(nodes[from[0]], from[1]);
    range.setEnd(nodes[to[0]], to[1]);
    return range;
  });
}

// Moves the words into the middle of what can be seen of the chat.
export function reveal(range: Range, pane: HTMLElement, head = 60) {
  // Wide tables and code scroll by themselves.
  for (
    let box = range.startContainer.parentElement;
    box && box !== pane;
    box = box.parentElement
  ) {
    if (box.scrollWidth <= box.clientWidth + 1) continue;
    const words = range.getBoundingClientRect(),
      frame = box.getBoundingClientRect();
    if (words.left < frame.left || words.right > frame.right)
      box.scrollLeft +=
        (words.left + words.right - frame.left - frame.right) / 2;
  }
  const words = range.getBoundingClientRect(),
    frame = pane.getBoundingClientRect();
  const off =
    (words.top + words.bottom) / 2 - (frame.top + head + frame.bottom) / 2;
  if (Math.abs(off) >= 1) pane.scrollTop += off;
}

const all = "posse-found",
  one = "posse-found-now";
let selectedMatch: Range | undefined;
// Painted by the browser, so the message itself stays as it is.
export function paint(found: Range[], now?: Range) {
  if (!("highlights" in CSS)) {
    // An older web view shows the current one as selected text.
    const selection = getSelection();
    if (now) {
      selection?.removeAllRanges();
      selection?.addRange(now);
    } else if (
      selection?.rangeCount &&
      selection.getRangeAt(0) === selectedMatch
    ) {
      selection.removeRange(selectedMatch);
    }
    selectedMatch = now;
    return;
  }
  if (!now) {
    CSS.highlights.delete(all);
    CSS.highlights.delete(one);
    return;
  }
  CSS.highlights.set(all, new Highlight(...found.filter((r) => r !== now)));
  const current = new Highlight(now);
  current.priority = 1;
  CSS.highlights.set(one, current);
}
