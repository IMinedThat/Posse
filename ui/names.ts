// Which bot an “@Name” in a message means. A message only keeps the words, and
// a bot can get another name later, so this window remembers who had which name
// and when. A name that could mean two bots, or none, stays ordinary text.
export type Named = { id: string; name: string; created?: string };
type Held = { name: string; from?: number; until?: number };
export type Names = Record<string, Held[]>;

export const key = (name: string) =>
  name.trim().replace(/\s+/g, " ").toLowerCase();

// Adds what changed since the last look. Without news it is the same object.
export function noted(book: Names, bots: Named[], now: number): Names {
  const next: Names = {};
  let news = Object.keys(book).some((id) => !bots.some((b) => b.id === id));
  for (const { id, name } of bots) {
    const held = book[id];
    const last = held?.at(-1);
    if (last?.name === name) next[id] = held;
    else {
      news = true;
      next[id] = last
        ? [
            ...held.slice(0, -1),
            { ...last, until: now },
            { name, from: now },
          ].slice(-8)
        : [{ name }];
    }
  }
  return news ? next : book;
}

// A new name is noticed a few seconds after it was given.
const late = 15_000;
// Everyone who went by a name at that moment. Null is a name with two owners.
export function whoWas(book: Names, bots: Named[], at?: string) {
  const time = at ? Date.parse(at) : NaN;
  const found = new Map<string, string | null>();
  for (const bot of bots) {
    if (Date.parse(bot.created ?? "") > time + late) continue;
    const held = (book[bot.id] ?? [{ name: bot.name }]).filter(
      ({ from, until }) =>
        Number.isNaN(time)
          ? until === undefined
          : (from ?? -Infinity) - late <= time && time <= (until ?? Infinity),
    );
    for (const name of new Set(held.map((x) => key(x.name)))) {
      if (!name) continue;
      const other = found.get(name);
      found.set(name, other === undefined || other === bot.id ? bot.id : null);
    }
  }
  return found;
}

export type Piece = string | { bot: string; text: string };
export type Finder = (text: string) => Piece[];
const escaped = (name: string) =>
  name.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&").replaceAll(" ", "\\s+");
export function finder(names: Map<string, string | null>): Finder {
  if (!names.size) return (text) => [text];
  // The longest name first, so “@Scout Two” never means Scout. An address, a
  // package or a path that merely holds the same letters is left alone.
  const pattern = new RegExp(
    "(?<![\\p{L}\\p{N}_@./+`-])@(" +
      [...names.keys()]
        .sort((a, b) => b.length - a.length)
        .map(escaped)
        .join("|") +
      ")(?![\\p{L}\\p{N}_]|[-./@][\\p{L}\\p{N}_])",
    "giu",
  );
  return (text) => {
    const pieces: Piece[] = [];
    let end = 0;
    for (const match of text.matchAll(pattern)) {
      const bot = names.get(key(match[1]));
      if (!bot) continue;
      if (match.index > end) pieces.push(text.slice(end, match.index));
      pieces.push({ bot, text: match[0] });
      end = match.index + match[0].length;
    }
    if (end < text.length || !pieces.length) pieces.push(text.slice(end));
    return pieces;
  };
}

// For text that is shown as it was typed. Code and addresses stay whole.
const literal = /(```[\s\S]*?(?:```|$)|`[^`\n]+`|https?:\/\/\S+)/i;
export const typed = (text: string, find: Finder): Piece[] =>
  text
    .split(literal)
    .flatMap((part, i) => (i % 2 ? [part] : part ? find(part) : []));

type Node = {
  type: string;
  value?: string;
  children?: Node[];
  data?: object;
};
// The same for Markdown, once it is known what is a link and what is code.
export function inTree(node: Node, find: Finder) {
  if (!node.children || ["link", "linkReference"].includes(node.type)) return;
  node.children = node.children.flatMap((child): Node[] => {
    if (child.type !== "text") {
      inTree(child, find);
      return [child];
    }
    return find(child.value ?? "").map((piece) =>
      typeof piece === "string"
        ? { type: "text", value: piece }
        : {
            type: "botName",
            data: { hName: "bot-name", hProperties: { bot: piece.bot } },
            children: [{ type: "text", value: piece.text }],
          },
    );
  });
}
