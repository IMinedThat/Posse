// The text of an email. Bots write it with a little Markdown, and it is kept
// that way. The card and the mailbox both get it from here, so what someone
// reads before they press Send is what goes out.
//
// Bold, italics, strikethrough, lists and links are formatting. Everything else
// stays the characters it is, on the card and in the email: a table, a picture
// or an HTML tag.
type Mark = "bold" | "italic" | "strike";
export type Part = { text: string; href?: string } & Partial<
  Record<Mark, true>
>;
export type Line = {
  kind: "text" | "bullet" | "number";
  // How deep it is in a list, and its number there.
  level: number;
  number?: number;
  parts: Part[];
};

// Stands between a sign and the letter next to it when someone made only part of
// a word italic. It is invisible, only write() puts it there, and nobody gets it.
const joint = "\u2060";
const address = /https?:\/\/[^\s<>"\u2060]+/gi;
// “https://example.com).” ends before the bracket and the full stop.
function trimmed(url: string) {
  for (;;) {
    const next = url.replace(/[*_~.,;:!?'’”\]]+$/, "");
    const more =
      next.endsWith(")") && next.split(")").length > next.split("(").length
        ? next.slice(0, -1)
        : next;
    if (more === url) return url;
    url = more;
  }
}
const addresses = (text: string) =>
  [...text.matchAll(address)].map((m) => ({
    from: m.index,
    to: m.index + trimmed(m[0]).length,
  }));
// Where a link may go. Anything else is only text.
export function target(href: string) {
  if (!/^(?:https?:\/\/|mailto:)[^\s<>"]+$/i.test(href)) return;
  if (!URL.canParse(href)) return;
  return href.replaceAll("(", "%28").replaceAll(")", "%29");
}
const host = (text: string) =>
  /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:[/?#:]\S*)?$/i
    .exec(text.trim())?.[1]
    .toLowerCase()
    .replace(/^www\./, "");
const alike = (a: Part, b: Part) =>
  a.href === b.href &&
  a.bold === b.bold &&
  a.italic === b.italic &&
  a.strike === b.strike;
// One way to write the same thing. An address that is written out needs no link
// of its own, and words that look like one address never lead to another.
export function tidy(parts: Part[]) {
  const all: Part[] = [];
  const add = (part: Part) => {
    if (!part.text) return;
    const last = all.at(-1);
    if (last && alike(last, part)) last.text += part.text;
    else all.push({ ...part });
  };
  for (const { href, ...part } of parts) {
    const to = href && target(href);
    const says = host(part.text);
    if (!to || !part.text.trim()) add(part);
    else if (/^https?:\/\/\S+$/i.test(part.text.trim())) {
      add(part);
      // The words were changed, or never said where it goes.
      if (target(part.text.trim()) !== to && host(to) !== says)
        add({ ...part, text: ` (${to})` });
    } else if (to.replace(/^mailto:/i, "") === part.text.trim()) add(part);
    else if (says && says !== host(to))
      add({ ...part, text: `${part.text} (${to.replace(/^mailto:/i, "")})` });
    else add({ ...part, href: to });
  }
  return all;
}

const link =
  /^\[((?:\\[[\]]|[^[\]\n])+)\]\(((?:https?:\/\/|mailto:)(?:[^\s()<>"]|\([^\s()<>"]*\))+)\)/i;
const word = /[\p{L}\p{N}]/u;
const styles: [string, Mark[]][] = [
  ["***", ["bold", "italic"]],
  ["**", ["bold"]],
  ["__", ["bold"]],
  ["~~", ["strike"]],
  ["*", ["italic"]],
  ["_", ["italic"]],
];
function inline(text: string, marks: Part = { text: "" }): Part[] {
  const parts: Part[] = [];
  const skip = addresses(text);
  let plain = "";
  const flush = () => {
    if (plain) parts.push({ ...marks, text: plain });
    plain = "";
  };
  // Signs that nothing ends from here on, so a long text is read once.
  const loose = new Set<string>();
  const inside = (i: number) => skip.find((s) => i >= s.from && i < s.to);
  // Where `sign` ends what it began. Its own signs in between belong to it.
  function end(sign: string, from: number) {
    const [one] = sign;
    for (let i = from; i < text.length; i++) {
      const url = inside(i);
      if (url) i = url.to - 1;
      else if (text[i] === "\\") i++;
      else if (text[i] === one) {
        let run = 1;
        while (text[i + run] === one) run++;
        const at = i + run - sign.length;
        const other = one !== "~" && run !== sign.length && run < 3;
        if (
          run >= sign.length &&
          !other &&
          at > from - 1 &&
          /\S/.test(text[i - 1]) &&
          (sign === "**" || sign === "~~" || !word.test(text[i + run] ?? ""))
        )
          return at;
        i += run - 1;
      }
    }
    return -1;
  }
  for (let i = 0; i < text.length;) {
    const url = inside(i);
    if (url) {
      plain += text.slice(i, url.to);
      i = url.to;
      continue;
    }
    if (text[i] === joint) {
      i++;
      continue;
    }
    if (text[i] === "\\" && /[*_~[\]]/.test(text[i + 1] ?? "")) {
      plain += text[i + 1];
      i += 2;
      continue;
    }
    const to = text[i] === "[" && text[i - 1] !== "!" && !marks.href;
    const found = to && link.exec(text.slice(i));
    if (found) {
      flush();
      parts.push(
        ...inline(found[1], { ...marks, href: found[2] }).filter((p) => p.text),
      );
      i += found[0].length;
      continue;
    }
    const style = styles.find(([sign]) => text.startsWith(sign, i));
    if (style) {
      const [sign, sets] = style;
      const from = i + sign.length;
      const opens =
        /[^\s]/.test(text[from] ?? "") &&
        (sign === "**" || sign === "~~" || !word.test(text[i - 1] ?? ""));
      const at = opens && !loose.has(sign) ? end(sign, from + 1) : -1;
      if (opens && at < 0) loose.add(sign);
      if (at > 0) {
        flush();
        const more = Object.fromEntries(sets.map((s) => [s, true]));
        parts.push(...inline(text.slice(from, at), { ...marks, ...more }));
        i = at + sign.length;
        continue;
      }
      // All of them, so the rest of “**” isn't read as “*”.
      plain += sign;
      i = from;
      continue;
    }
    plain += text[i++];
  }
  flush();
  return parts;
}
// One line by itself, with how far it is indented.
function single(text: string): Line & { indent: number; sign?: string } {
  const [, space, rest] = /^([ \t]*)(.*)$/s.exec(text)!;
  const indent = space.replaceAll("\t", "    ").length;
  const item = /^(?:([-*•])|(\d{1,3})\.)(?:[ \t]+(.*)|)$/s.exec(rest);
  // “-” or “12.” alone is no list. An item that is still empty has its space.
  if (item && item[3] !== undefined)
    return {
      kind: item[1] ? "bullet" : "number",
      level: 0,
      ...(item[2] && { number: Number(item[2]) }),
      parts: tidy(inline(item[3])),
      indent,
      sign: item[1],
    };
  const title = /^#{1,6}[ \t]+(\S.*)$/s.exec(rest);
  const words = rest
    .replace(/^\\([-•#])/, "$1")
    .replace(/^(\d{1,3})\\\./, "$1.");
  return {
    kind: "text",
    level: 0,
    parts: tidy(
      title
        ? inline(title[1], { text: "", bold: true })
        : [{ text: space }, ...inline(words)],
    ),
    indent,
  };
}
const says = (line: Line) => line.parts.some((p) => p.text.trim());
export function parse(body: string): Line[] {
  const all = body.split(/\r?\n/).map(single);
  // “- Sam” at the very end is how someone signs.
  const last = all.findLastIndex(says);
  if (all[last]?.sign === "-" && all[last - 1]?.kind !== "bullet" && last > 0)
    all[last] = {
      ...all[last],
      kind: "text",
      parts: tidy([{ text: "- " }, ...all[last].parts]),
    };
  const deep: number[] = [];
  return all.map(({ kind, number, parts, indent }) => {
    if (kind === "text") {
      deep.length = 0;
      return { kind, level: 0, parts };
    }
    while (deep.length > 1 && indent < deep.at(-1)!) deep.pop();
    if (!deep.length || indent >= deep.at(-1)! + 2) deep.push(indent);
    return {
      kind,
      level: deep.length - 1,
      ...(number !== undefined && { number }),
      parts,
    };
  });
}

// The other way round, for what a person wrote on the card. What stands next to
// each other shares its signs, from the outer ones to the inner ones.
const outside = ["href", "strike", "bold", "italic"] as const;
const signs = { strike: "~~", bold: "**", italic: "*" };
function marked(
  parts: Part[],
  text: (words: string) => string,
  gap = "",
  [mark, ...inner]: readonly (typeof outside)[number][] = outside,
): string {
  if (!mark) return text(parts.map((p) => p.text).join(""));
  let out = "";
  for (let i = 0; i < parts.length;) {
    const from = i;
    const has = parts[i][mark];
    while (i < parts.length && parts[i][mark] === has) i++;
    const said = marked(parts.slice(from, i), text, gap, inner);
    // A sign never stands next to a space.
    const [, before, words, after] = /^(\s*)(.*?)(\s*)$/s.exec(said)!;
    if (!has || !words) out += said;
    else if (mark === "href")
      out += `${before}${gap}[${words}](${has})${gap}${after}`;
    else {
      const sign = signs[mark];
      out += before + gap + sign + gap + words + gap + sign + gap + after;
    }
  }
  return out;
}
const escaped = (text: string) => {
  let from = 0;
  let out = "";
  for (const url of [...addresses(text), { from: text.length, to: 0 }]) {
    out += text.slice(from, url.from).replace(/[*_~[\]]/g, "\\$&");
    if (url.to) out += text.slice(url.from, (from = url.to));
  }
  return out;
};
// Spaces have no weight, so where one ends up doesn't matter.
const shape = (parts: Part[]) =>
  JSON.stringify(
    parts.flatMap((p) =>
      [...p.text].map((c) =>
        /\s/.test(c) ? c : [c, !!p.bold, !!p.italic, !!p.strike, p.href ?? ""],
      ),
    ),
  );
export function write(lines: Line[]) {
  return lines
    .map((line, i) => {
      const list = line.kind !== "text";
      const parts = tidy(line.parts);
      // An item starts with its first word.
      while (list && parts[0] && /^\s/.test(parts[0].text)) {
        parts[0].text = parts[0].text.trimStart();
        if (!parts[0].text) parts.shift();
      }
      const ends =
        !lines.slice(i + 1).some(says) && lines[i - 1]?.kind !== "bullet";
      const start = !list
        ? ""
        : "   ".repeat(line.level) +
          (line.kind === "number" ? line.number + ". " : ends ? "* " : "- ");
      const guard = (text: string) =>
        list
          ? text
          : text
              .replace(/^([ \t]*)([-*•#])(?=[ \t#]|$)/, "$1\\$2")
              .replace(/^([ \t]*\d{1,3})\.(?=[ \t])/, "$1\\.");
      for (const text of [
        marked(parts, (words) => words),
        guard(marked(parts, (words) => words)),
        guard(marked(parts, escaped)),
        guard(marked(parts, escaped, joint)),
      ]) {
        const read = single(start + text);
        if (read.kind === line.kind && shape(read.parts) === shape(parts))
          return start + text;
      }
      // Too tangled to write down, so it goes without its formatting.
      return start + guard(escaped(parts.map((p) => p.text).join("")));
    })
    .join("\n");
}
// Words that are meant exactly as they are.
export const literal = (text: string) =>
  write(
    text
      .split(/\r?\n/)
      .map((t) => ({ kind: "text", level: 0, parts: [{ text: t }] })),
  );

const safe = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const quoted = (text: string) => safe(text).replaceAll('"', "&quot;");
// HTML drops a space at the start of a line and next to another one.
const spaced = (text: string, first: boolean, last: boolean) => {
  let t = text
    .replaceAll("\t", "    ")
    .replace(/ {2,}/g, (s) => "\u00a0".repeat(s.length - 1).concat(" "));
  if (first) t = t.replace(/^ /, "\u00a0");
  if (last) t = t.replace(/ $/, "\u00a0");
  return t;
};
function shown(parts: Part[]) {
  return (
    parts
      .map((p, i) => {
        const text = spaced(p.text, !i, i === parts.length - 1);
        let out = "";
        let from = 0;
        for (const url of p.href ? [] : addresses(text)) {
          const to = text.slice(url.from, url.to);
          out += safe(text.slice(from, url.from));
          out += URL.canParse(to)
            ? `<a href="${quoted(to)}">${safe(to)}</a>`
            : safe(to);
          from = url.to;
        }
        out += safe(text.slice(from));
        if (p.strike) out = `<s>${out}</s>`;
        if (p.italic) out = `<i>${out}</i>`;
        if (p.bold) out = `<b>${out}</b>`;
        return p.href ? `<a href="${quoted(p.href)}">${out}</a>` : out;
      })
      .join("")
      .replaceAll("\u00a0", "&nbsp;") || "<br>"
  );
}
// Only these tags, and every word escaped. Each line is a line of its own, the
// way mail programs write them.
export function html(lines: Line[]) {
  let out = "";
  const open: { tag: string; next: number }[] = [];
  const close = () => (out += `</li></${open.pop()!.tag}>`);
  for (const line of lines) {
    if (line.kind === "text") {
      while (open.length) close();
      out += `<div>${shown(line.parts)}</div>`;
      continue;
    }
    const tag = line.kind === "bullet" ? "ul" : "ol";
    while (open.length > line.level + 1) close();
    const same = open.length === line.level + 1 ? open.at(-1) : undefined;
    if (
      same &&
      (same.tag !== tag || (tag === "ol" && same.next !== line.number))
    )
      close();
    if (open.length === line.level + 1) out += "</li>";
    else {
      const from = line.number !== undefined && line.number !== 1;
      out += `<${tag}${from ? ` start="${line.number}"` : ""} style="margin:0;padding-left:24px">`;
      open.push({ tag, next: line.number ?? 0 });
    }
    open.at(-1)!.next = (line.number ?? 0) + 1;
    out += `<li>${shown(line.parts)}`;
  }
  while (open.length) close();
  return out;
}
// Without any formatting, a link says where it goes, and struck out words don't
// read as if they still counted.
export const plain = (lines: Line[]) =>
  lines
    .map(
      (line) =>
        "  ".repeat(line.level) +
        { text: "", bullet: "- ", number: line.number + ". " }[line.kind] +
        line.parts
          .map((p) => {
            const [, before, words, after] = /^(\s*)(.*?)(\s*)$/s.exec(p.text)!;
            return (
              (p.strike && words ? `${before}~~${words}~~${after}` : p.text) +
              (p.href ? ` (${p.href.replace(/^mailto:/i, "")})` : "")
            );
          })
          .join(""),
    )
    .join("\n");
const formatted = (lines: Line[]) =>
  lines.some(
    (l) =>
      l.kind !== "text" ||
      l.parts.some((p) => p.bold || p.italic || p.strike || p.href),
  );
// What the mailbox gets. An email without formatting stays plain text.
export function outgoing(body: string) {
  const lines = parse(body);
  return formatted(lines)
    ? { content: `<div dir="auto">${html(lines)}</div>`, is_html: true }
    : { content: plain(lines), is_html: false };
}
// The links that don't say themselves where they go.
export const links = (lines: Line[]) =>
  lines.flatMap((l) =>
    l.parts.flatMap((p) => (p.href ? [{ text: p.text, href: p.href }] : [])),
  );

// Characters a mailbox would turn down, or that make text read differently from
// what it is.
export const cleaned = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/g,
      "",
    );

// What a bot may say about how its email looks, because it is so.
export function looks(body: string) {
  const lines = parse(body);
  const of = (mark: Mark) =>
    lines
      .flatMap((l) => l.parts.filter((p) => p[mark]))
      .map((p) => p.text.trim())
      .filter(Boolean)
      .map((text) => `“${text.length > 40 ? text.slice(0, 39) + "…" : text}”`)
      .slice(0, 5)
      .join(", ");
  const items = lines.filter((l) => l.kind !== "text").length;
  const has = [
    of("bold") && "bold: " + of("bold"),
    of("italic") && "italic: " + of("italic"),
    of("strike") && "struck through: " + of("strike"),
    items && `list items: ${items}`,
    links(lines).length && `links behind words: ${links(lines).length}`,
  ].filter(Boolean);
  const text = plain(lines);
  const literally = [
    /^\s*\|.+\|\s*$/m.test(text) && "a table",
    /```/.test(text) && "code marks",
    /!\[/.test(text) && "a picture",
    /<\/?(?:a|b|br|div|em|h\d|i|li|ol|p|span|strong|table|u|ul)\b[^<>]*>/i.test(
      text,
    ) && "HTML tags",
  ].filter(Boolean);
  return (
    (has.length
      ? `This is all the formatting it has: ${has.join("; ")}. `
      : "It is plain text, without any formatting. ") +
    "Never say it has any other. " +
    (literally.length
      ? `An email can’t have ${literally.join(" or ")} here, so that shows as the characters you typed. Show a new version without it. `
      : "")
  );
}
