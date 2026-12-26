// A message in one line of plain words, for lists, tooltips and screen readers.
// The chat draws the Markdown. Here only what it says is left, with every
// number, and a text that was cut off halfway doesn't leave half a mark behind.
const marker = "\u0000";
// Longer ones are cut in the list anyway.
const shortest = 160;

function inline(text: string) {
  // What is between backticks is meant literally, so it sits out the rest.
  const kept: string[] = [];
  // A URL can itself contain a protected escape or inline code.
  const placeholder = /\u0000(\d+)\u0000/g;
  const restore = (_: string, n: string) => kept[Number(n)];
  const keep = (value: string) =>
    marker + (kept.push(value.replace(placeholder, restore)) - 1) + marker;
  return (
    text
      .replaceAll(marker, "")
      .replace(/(`+)(.+?)\1(?!`)/g, (_, _ticks, code: string) =>
        keep(code.trim()),
      )
      .replace(/\\([!-/:-@[-`{-~])/g, (_, sign: string) => keep(sign))
      .replace(/<br\s*\/?>/gi, " ")
      .replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/g, (_, url: string) =>
        keep(url.replace(/^mailto:/, "")),
      )
      // The words of a link or picture, also when its address was cut off.
      .replace(
        /!?\[([^\[\]]*)\](?:\([^()\s]*(?:\([^()\s]*\)[^()\s]*)*(?:\s+["'][^"']*["'])?\)|\([^()]*$|\[[^\[\]]*\])/g,
        "$1",
      )
      .replace(/\[\^[^\]\s]+\]/g, "")
      // Addresses may hold underscores that aren't emphasis.
      .replace(/https?:\/\/[^\s*]+/g, (url) => keep(url))
      .replace(/(\*\*\*|\*\*|~~)(?=\S)(.+?)(?<=\S)\1/g, "$2")
      .replace(/(?<!\w)(___|__|_)(?=\S)(.+?)(?<=\S)\1(?!\w)/g, "$2")
      .replace(/(?<![\w*])\*(?=[^\s*])([^*]+?)(?<=\S)\*(?![\w*])/g, "$1")
      // Opened, and cut off before it closed.
      .replace(/(^|[\s("“])(?:\*{1,3}|__|~~)(?=[^\s*_~])/g, "$1")
      .replaceAll("`", "")
      .replace(/(?:^|\s)!?\[[^\]]*$/, (rest) => rest.replace(/!?\[/, ""))
      .replace(/(?:\s*(?:\*+|~~))+\s*$/, "")
      .replace(placeholder, restore)
      .replace(/\s+/g, " ")
      .trim()
  );
}
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((cell) => inline(cell.replaceAll("\\|", "|")));
// The line under the names of the columns, or as much of it as there is.
const ruled = (line: string) =>
  /^\s*\|?[\s:|-]*-[\s:|-]*$/.test(line) && line.includes("|");
const isRow = (line: string) => /^\s*\||(?<!\\)\|\s*$/.test(line);

// A quote asks for all of it.
export function plain(source: string, longest = shortest) {
  const text = source.slice(0, longest * 2.5);
  const lines = text.split(/\r\n?|\n/);
  // Each part and whether it reads on from the one before.
  const parts: { text: string; on?: boolean }[] = [];
  const say = (value: string, on = false) => {
    if (value) parts.push({ text: value, on });
  };
  let fence = "",
    follows = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const tick = /^\s*(`{3,}|~{3,})\s*([\w-]*)/.exec(line);
    if (fence) {
      if (tick && !tick[2] && line.trim().startsWith(fence)) fence = "";
      else if (fence !== "chart") say(line.trim(), true);
      if (tick && fence === "chart") fence = "";
      follows = false;
      continue;
    }
    if (tick) {
      // A chart is written as numbers nobody would read out.
      fence = tick[2] === "chart" ? "chart" : tick[1];
      if (fence === "chart") say("Chart");
      follows = false;
      continue;
    }
    if (isRow(line) || (line.includes("|") && ruled(lines[i + 1] ?? ""))) {
      const rows: string[][] = [];
      let head = false;
      for (; i < lines.length && lines[i].includes("|"); i++)
        if (ruled(lines[i])) head = rows.length === 1;
        else rows.push(cells(lines[i]));
      i--;
      // The names of the columns say little once there are rows to show.
      const names = head && rows.length > 1 ? rows.shift() : undefined;
      for (const row of rows) {
        const [first, ...rest] = row.map((cell, n) =>
          n > 1 || (n === 1 && row.length > 2)
            ? cell && [names?.[n], cell].filter(Boolean).join(" ")
            : cell,
        );
        const others = rest.filter(Boolean).join(", ");
        say(
          first && others
            ? first + (row.length > 2 ? ": " : " ") + others
            : first || others,
        );
      }
      follows = false;
      continue;
    }
    const bare = line.replace(/^\s*(?:>\s?)+/, "");
    // Lines between parts, and the ones under a title.
    if (!bare.trim() || /^\s{0,3}([-*_=])(?:\s*\1){2,}\s*$/.test(bare)) {
      follows = false;
      continue;
    }
    const title = /^\s{0,3}#{1,6}(?:\s+(.*?)(?:\s+#+)?\s*)?$/.exec(bare);
    const item = /^\s*[-*+•](?:\s+|$)(?:\[([ xX])\](?:\s+|$))?(.*)$/.exec(bare);
    if (title) say(inline(title[1] ?? ""));
    else if (item)
      say((/x/i.test(item[1] ?? "") ? "✓ " : "") + inline(item[2]));
    else say(inline(bare), follows);
    follows = !title && !/^\s*\d+[.)]\s/.test(bare);
  }
  let said = "";
  for (const part of parts)
    said +=
      (!said ? "" : part.on || /[.!?:;,…]["”’)]?$/.test(said) ? " " : " · ") +
      part.text;
  // A message of nothing but signs still says something.
  said ||= text.replace(/\s+/g, " ").trim();
  if (said.length <= longest) return said;
  const cut = said.slice(0, longest);
  return (
    cut.slice(0, Math.max(cut.lastIndexOf(" "), longest * 0.75)).trimEnd() + "…"
  );
}
