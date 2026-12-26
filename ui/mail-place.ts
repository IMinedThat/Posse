// Where someone is in the text of an email: which line, and how many characters
// into it. The card draws that text anew whenever it can look different, and
// this finds the same place again.
import type { Line } from "../controller/mail-format.ts";
import { readBack } from "./mail-body.ts";

export type Spot = { line: number; column: number };
export type Place = { from: Spot; to: Spot };
const size = (line: Line) => line.parts.reduce((n, p) => n + p.text.length, 0);

function spotOf(root: Node, node: Node, offset: number): Spot {
  // Pasted text can contain private-use characters too. Use a distinct
  // terminator so the marker cannot overlap a prefix just before the caret.
  const text = (root.textContent ?? "").replace(/[\u200b\ufeff]/g, "");
  let mark = "\ue000";
  for (let i = 0; text.includes(mark); i++) mark = "\ue000" + i + "\ue001";
  const path: number[] = [];
  for (let at = node; at !== root; at = at.parentNode!)
    path.unshift([...at.parentNode!.childNodes].indexOf(at as ChildNode));
  const copy = root.cloneNode(true);
  let at: Node = copy;
  for (const i of path) at = at.childNodes[i];
  if (at.nodeType === 3)
    at.nodeValue =
      at.nodeValue!.slice(0, offset) + mark + at.nodeValue!.slice(offset);
  else {
    let before = at.childNodes[offset] ?? null;
    // After the break that only keeps an empty line open is still in that line.
    if (!before && at.lastChild?.nodeName === "BR") before = at.lastChild;
    at.insertBefore(document.createTextNode(mark), before);
  }
  const lines = readBack(copy);
  const line = lines.findIndex((l) =>
    l.parts.some((p) => p.text.includes(mark)),
  );
  return {
    line: Math.max(0, line),
    column: (lines[line]?.parts.map((p) => p.text).join("") ?? "").indexOf(
      mark,
    ),
  };
}
// What is selected there, if anything is.
export function rangeIn(root: Node) {
  const selected = getSelection();
  if (!selected?.rangeCount) return;
  const range = selected.getRangeAt(0);
  return root.contains(range.commonAncestorContainer) ? range : undefined;
}
export function placeIn(root: Node, range = rangeIn(root)): Place | undefined {
  if (!range || !root.contains(range.commonAncestorContainer)) return;
  const from = spotOf(root, range.startContainer, range.startOffset);
  return {
    from,
    to: range.collapsed
      ? from
      : spotOf(root, range.endContainer, range.endOffset),
  };
}

// The elements that hold one line each, in the HTML of mail-format.ts.
function find(root: Element, { line, column }: Spot): [Node, number] {
  const all = root.querySelectorAll("div, li");
  const at = all[Math.min(line, all.length - 1)];
  if (!at) return [root, 0];
  let left = Math.max(0, column);
  let last: [Node, number] = [at, 0];
  const look = (node: Node): [Node, number] | undefined => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        const { length } = child.nodeValue!;
        if (left <= length) return [child, left];
        left -= length;
        last = [child, length];
      } else if (!/^[OU]L$/.test(child.nodeName)) {
        const found = look(child);
        if (found) return found;
      }
    }
  };
  return look(at) ?? last;
}
// Only for a text that was just drawn.
export function select(root: Element, { from, to }: Place) {
  const range = document.createRange();
  range.setStart(...find(root, from));
  range.setEnd(...find(root, to));
  const selected = getSelection()!;
  selected.removeAllRanges();
  selected.addRange(range);
}
// The end of a text, for someone who comes back to one they never were in.
export const endOf = (lines: Line[]): Place => {
  const at = {
    line: Math.max(0, lines.length - 1),
    column: lines.length ? size(lines.at(-1)!) : 0,
  };
  return { from: at, to: at };
};

type Entry = { body: string; place?: Place };
// What someone did to the text, one thing at a time. The browser keeps a list of
// its own, but that breaks as soon as the text is drawn anew.
export class History {
  private past: Entry[] = [];
  private future: Entry[] = [];
  private kind = "";
  private at = 0;
  constructor(private now: Entry) {}
  // Words from somewhere else. Undoing past those would bring back older ones.
  reset(body: string) {
    this.past = [];
    this.future = [];
    this.now = { body };
    this.kind = "";
  }
  // The next thing they do is one of its own.
  pause() {
    this.kind = "";
  }
  // Right before a change. True if it starts something new, and then where they
  // are is worth knowing.
  starts(kind: string, time: number) {
    return !kind || kind !== this.kind || time - this.at > 1000;
  }
  stand(place?: Place) {
    if (place) this.now.place = place;
  }
  change(body: string, kind: string, time: number) {
    if (body === this.now.body) return;
    if (this.starts(kind, time) || !this.past.length) {
      this.past.push(this.now);
      if (this.past.length > 200) this.past.shift();
    }
    this.now = { body };
    this.future = [];
    this.kind = kind;
    this.at = time;
  }
  private step(from: Entry[], to: Entry[]) {
    const next = from.pop();
    if (!next) return;
    to.push(this.now);
    this.now = next;
    this.kind = "";
    return next;
  }
  undo = () => this.step(this.past, this.future);
  redo = () => this.step(this.future, this.past);
}
