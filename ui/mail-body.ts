// The text of an email while someone types in it. The browser edits what
// controller/mail-format.ts drew, and this reads it back into the same words.
import type { Line, Part } from "../controller/mail-format.ts";

type Marks = Omit<Part, "text">;
type Item = Pick<Line, "kind" | "level" | "number">;
const blocks = new Set(
  "ADDRESS ARTICLE BLOCKQUOTE DD DIV DL DT FOOTER H1 H2 H3 H4 H5 H6 HEADER LI MAIN OL P PRE SECTION TABLE TBODY TR UL".split(
    " ",
  ),
);
const unseen = new Set(
  "BASE BUTTON HEAD IFRAME LINK META NOSCRIPT OBJECT SCRIPT SELECT STYLE SVG TEMPLATE TEXTAREA TITLE VIDEO".split(
    " ",
  ),
);
function styled(node: HTMLElement, marks: Marks): Marks {
  const next = { ...marks };
  const { nodeName, style } = node;
  if (/^(?:B|STRONG|H[1-6])$/.test(nodeName)) next.bold = true;
  if (/^(?:I|EM)$/.test(nodeName)) next.italic = true;
  if (/^(?:S|STRIKE|DEL)$/.test(nodeName)) next.strike = true;
  const { fontWeight, fontStyle, textDecorationLine } = style;
  if (/^(?:bold|bolder|[6-9]00)$/.test(fontWeight)) next.bold = true;
  else if (fontWeight) delete next.bold;
  if (/italic|oblique/.test(fontStyle)) next.italic = true;
  else if (fontStyle) delete next.italic;
  if (textDecorationLine.includes("line-through")) next.strike = true;
  if (nodeName === "A" && node.hasAttribute("href"))
    next.href = node.getAttribute("href")!;
  return next;
}
// What someone sees in there, line by line. Text from another program can have
// anything in it, and only words, lists, links and plain formatting are kept.
export function readBack(root: Node, pasted = false): Line[] {
  const lines: Line[] = [];
  let line: Line | undefined;
  // The item whose first line is still to come.
  let item: Item | undefined;
  const begin = () => {
    line ??= { kind: "text", level: 0, ...item, parts: [] };
    item = undefined;
    return line;
  };
  const end = () => {
    if (line) lines.push(line);
    line = undefined;
  };
  function walk(node: Node, marks: Marks, depth: number) {
    if (node.nodeType === 3) {
      const text = node
        .nodeValue!.replace(/[ \t\r\n]+/g, " ")
        .replace(/[\u200b\ufeff]/g, "");
      if (!text || (text === " " && !line)) return;
      begin().parts.push({ ...marks, text: text.replaceAll("\u00a0", " ") });
      return;
    }
    if (node.nodeType !== 1 || unseen.has(node.nodeName.toUpperCase())) return;
    const at = node as HTMLElement;
    if (at.nodeName === "BR") {
      begin();
      end();
      return;
    }
    const next = styled(at, marks);
    const block = blocks.has(at.nodeName);
    if (!block) {
      for (const child of at.childNodes) walk(child, next, depth);
      if (/^T[DH]$/.test(at.nodeName)) begin().parts.push({ text: "  " });
      return;
    }
    end();
    const list = /^[OU]L$/.test(at.nodeName);
    let number = Number(at.getAttribute("start") ?? 1);
    for (const child of at.childNodes) {
      if (list && child.nodeName === "LI") {
        item =
          at.nodeName === "UL"
            ? { kind: "bullet", level: depth }
            : { kind: "number", level: depth, number: number++ };
        walk(child, next, depth + 1);
        // An empty one is still an item.
        if (item) begin();
        end();
      } else walk(child, next, list ? depth + 1 : depth);
    }
    end();
    // A paragraph has room below it that would be lost here.
    if (pasted && at.nodeName === "P" && at.nextElementSibling)
      lines.push({ kind: "text", level: 0, parts: [] });
  }
  for (const child of root.childNodes) walk(child, {}, 0);
  end();
  return lines;
}
