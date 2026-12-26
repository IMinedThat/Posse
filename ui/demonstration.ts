// What a demonstration turns into. Everything here is plain words: no picture,
// no typed text and nothing from the clipboard ever gets this far.
import { safeTask } from "../controller/procedure-check.ts";

// The same lines are shown, edited and saved. Reading them never sends input.
export const unclear = (line: string) =>
  /^(?:Right-|Double-)?Click at \d+, \d+ — describe the target$/i.test(
    line.trim(),
  );
// "Double-click at 4, 5 — …" with somebody's words for what it was.
export const named = (line: string, words: string) =>
  line.trim().split(" ")[0] + " " + words;
// The same for people, who can't do much with a place on a screen.
export const nameless = (line: string) =>
  line.trim().split(" ")[0] + " without a name";
export const ask = "Stop and ask me what to click here";

// A task as people read it: numbered steps, and what belongs to them.
const label = /^(Note|Check|Stop before|Example|Requires):[ \t]?(.*)$/i;
const tags = ["Note", "Check", "Stop before", "Example", "Requires"];
export type Line = { tag?: string; words: string; number?: number };
export function outline(text: string): Line[] {
  let count = 0;
  return text.split("\n").map((row) => {
    const [, tag, rest] = label.exec(row.trim()) ?? [];
    const line = tag
      ? {
          tag: tags.find((l) => l.toLowerCase() === tag.toLowerCase()),
          words: rest,
        }
      : { words: row };
    // Counts like a dry run does.
    const step =
      row.trim() &&
      !["Example", "Requires"].includes(line.tag ?? "") &&
      (line.tag !== "Note" || !count);
    return step ? { ...line, number: ++count } : line;
  });
}
// Lines nobody filled in say nothing.
export const tidy = (text: string) =>
  text
    .split("\n")
    .filter((row) => (label.exec(row.trim())?.[2] ?? row).trim())
    .join("\n");
// {{report_name}} is "Report name" everywhere a person reads it.
export const fieldName = (slot: string) => {
  const words = slot.replace(/_+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export function shift<T>(list: readonly T[], from: number, by: number) {
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (by) next.splice(from + by, 0, item);
  return next;
}

// The only names the computer may pass on, as in computers/screen.py.
const labels = new Set(
  "export download open save copy next back search filter reports print cancel close settings refresh".split(
    " ",
  ),
);
// What a dry run can compare with the screen by itself.
export function target(line: string) {
  const name = /^(?:right-|double-)?click (.+)$/i.exec(line.trim())?.[1];
  return name && labels.has(name.toLowerCase()) ? name : undefined;
}

export type Input = {
  kind: "click" | "text" | "key";
  button?: number;
  x?: number;
  y?: number;
  key?: string;
  // The second click of two. Only the page knows this.
  double?: boolean;
};
type Seen =
  // `own` are somebody's own words, which they can change again.
  | { kind: "say"; text: string; own?: true }
  | { kind: "repeat"; text: string }
  | { kind: "place"; click: string; x: number; y: number; words: string }
  | { kind: "typed"; words: string; slot: string };
type Double = { kind: "double" };
export type Step = Seen & { id: number; times: number };

const plainKeys: Record<string, string> = {
  Return: "Enter",
  Tab: "Tab",
  Escape: "Escape",
  Left: "Left",
  Right: "Right",
  Up: "Up",
  Down: "Down",
  Home: "Home",
  End: "End",
  Page_Up: "Page Up",
  Page_Down: "Page Down",
};
const shortcuts: Record<string, string> = {
  "ctrl+a": "Select everything with Ctrl+A",
  "ctrl+c": "Copy the selection with Ctrl+C",
  "ctrl+x": "Cut the selection with Ctrl+X",
  "ctrl+v": "Paste with Ctrl+V",
  "ctrl+f": "Find on the page with Ctrl+F",
  "ctrl+l": "Go to the address bar with Ctrl+L",
  "ctrl+n": "Start a new one with Ctrl+N",
  "ctrl+p": "Print with Ctrl+P",
  "ctrl+r": "Reload with Ctrl+R",
  "ctrl+s": "Save with Ctrl+S",
  "ctrl+t": "Open a new tab with Ctrl+T",
  "ctrl+z": "Undo with Ctrl+Z",
};
export const scrolls = (d: Input) =>
  d.kind === "click" && (d.button === 4 || d.button === 5);

// One action, once the computer has answered. "pause" means the screen may hold
// something private, or that the computer couldn't tell.
export function seen(
  d: Input,
  answer: unknown,
): Seen | Double | "pause" | undefined {
  if (scrolls(d))
    return {
      kind: "repeat",
      text: d.button === 5 ? "Scroll down" : "Scroll up",
    };
  if (answer === "pause") return "pause";
  if (d.double) return { kind: "double" };
  if (d.kind === "text") return { kind: "typed", words: "", slot: "" };
  if (d.kind === "key") {
    const key = d.key ?? "";
    if (Object.hasOwn(shortcuts, key))
      return { kind: "say", text: shortcuts[key] };
    if (Object.hasOwn(plainKeys, key))
      return { kind: "repeat", text: "Press " + plainKeys[key] };
    return;
  }
  const click = d.button === 3 ? "Right-click" : "Click";
  if (typeof answer === "string" && labels.has(answer.toLowerCase()))
    return { kind: "say", text: click + " " + answer };
  return {
    kind: "place",
    click,
    x: Number(d.x),
    y: Number(d.y),
    words: "",
  };
}

// Notes can be put in the middle, so the last step isn't always the newest.
const newest = (steps: Step[]) => Math.max(0, ...steps.map((s) => s.id));
export function add(steps: Step[], next: Seen | Double): Step[] {
  const last = steps.at(-1);
  if (next.kind === "double") {
    if (last?.kind === "place" && last.click === "Click")
      return [...steps.slice(0, -1), { ...last, click: "Double-click" }];
    if (last?.kind === "say" && !last.own && /^Click /.test(last.text))
      return [
        ...steps.slice(0, -1),
        { ...last, text: "Double-click " + last.text.slice(6) },
      ];
    return steps;
  }
  if (
    last?.kind === "repeat" &&
    next.kind === "repeat" &&
    last.text === next.text
  )
    return [...steps.slice(0, -1), { ...last, times: last.times + 1 }];
  if (last?.kind === "typed" && next.kind === "typed") return steps;
  if (next.kind === "typed") {
    const used = new Set(
      steps.flatMap((s) => (s.kind === "typed" ? [s.slot] : [])),
    );
    let n = 1;
    while (used.has(n === 1 ? "text" : "text_" + n)) n++;
    next = { ...next, slot: n === 1 ? "text" : "text_" + n };
  }
  return [...steps, { ...next, id: newest(steps) + 1, times: 1 }];
}

// "The report's name" becomes {{the_reports_name}}, a box to fill in each time.
export function slot(words: string) {
  return words
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "_")
    .replace(/^[\d_]+/, "")
    .slice(0, 40)
    .replace(/_+$/, "");
}
const oneLine = (words: string) => words.replace(/\s+/g, " ").trim();
export function line(step: Step) {
  // A password typed as the name of a step never gets into the task.
  const said = "words" in step && safeTask(step.words) ? step.words : "";
  if (step.kind === "typed")
    return "Type {{" + (slot(said) || step.slot) + "}}";
  if (step.kind === "place") {
    const words = oneLine(said).replace(
      /^(?:right-|double-)?click(?: on)? /i,
      "",
    );
    return words
      ? step.click + " " + words
      : step.click + " at " + step.x + ", " + step.y + " — describe the target";
  }
  // Scrolling comes in dozens of small turns, which say nothing.
  return step.kind === "repeat" && step.times > 1 && /^Press/.test(step.text)
    ? step.text + " " + step.times + " times"
    : step.text;
}
export const compose = (steps: Step[], before = "") =>
  [before.trim(), ...steps.map(line)].filter(Boolean).join("\n");

export const isNote = (step: Step) =>
  step.kind === "say" && step.text.startsWith("Note: ");
// Where the notes of one step end.
function after(steps: Step[], at: number) {
  let end = at + 1;
  while (end < steps.length && isNote(steps[end])) end++;
  return end;
}
// An explanation in the person's own words, below the step it is about. Without
// one it is about the last step.
export function explain(steps: Step[], words: string, about?: number) {
  const text = oneLine(words);
  if (!text || !safeTask(text)) return;
  const at = steps.findIndex((s) => s.id === about);
  const [note] = add([], { kind: "say", text: "Note: " + text, own: true });
  const end = at < 0 ? steps.length : after(steps, at);
  return [
    ...steps.slice(0, end),
    { ...note, id: newest(steps) + 1 },
    ...steps.slice(end),
  ];
}
// A step nobody recorded, such as one on a private screen.
export function describe(steps: Step[], words: string) {
  const text = oneLine(words);
  return text && safeTask(text)
    ? add(steps, { kind: "say", text, own: true })
    : undefined;
}
// Other words for a step or a note somebody wrote. What was recorded stays as
// it happened, and what can't be kept changes nothing.
export function reword(steps: Step[], id: number, words: string) {
  const text = oneLine(words);
  if (!text || !safeTask(text)) return;
  return steps.map((step) =>
    step.id === id && step.kind === "say" && step.own
      ? { ...step, text: (isNote(step) ? "Note: " : "") + text }
      : step,
  );
}
// A step goes together with its notes, and comes back with them.
export function remove(steps: Step[], id: number) {
  const at = steps.findIndex((s) => s.id === id);
  const end = isNote(steps[at]) ? at + 1 : after(steps, at);
  return {
    steps: [...steps.slice(0, at), ...steps.slice(end)],
    gone: { at, steps: steps.slice(at, end) },
  };
}
export function restore(
  steps: Step[],
  gone: ReturnType<typeof remove>["gone"],
) {
  const from = newest(steps);
  return [
    ...steps.slice(0, gone.at),
    // What was recorded since may have taken its number.
    ...gone.steps.map((s, i) => ({ ...s, id: from + i + 1 })),
    ...steps.slice(gone.at),
  ];
}
export const limit = 3000;
// Leaves room to describe and correct what was shown.
export const full = (steps: Step[], before = "") =>
  compose(steps, before).length > limit - 300;

// A dry run goes step by step. Notes stay with the step they explain.
export function rehearsal(text: string) {
  const steps: string[] = [];
  for (const row of text.split("\n").map((s) => s.trim())) {
    if (!row || /^(?:Example|Requires):/i.test(row)) continue;
    if (/^Note:/i.test(row) && steps.length)
      steps[steps.length - 1] += "\n" + row;
    else steps.push(row);
  }
  return steps;
}

// "Teach you to export a report" names a task. Anything longer is its steps.
export function spoken(text: string) {
  const rest = text
    .trim()
    .replace(/^teach (?:a task|you)[:, ]*/i, "")
    .trim();
  const named = /^(?:how )?to ([^\n,;:]{1,80}?)[.!]?$/i.exec(rest);
  return named && !/\bthen\b/i.test(rest)
    ? { name: named[1], steps: "" }
    : { name: "", steps: rest };
}
