import { cloneElement, isValidElement, type ReactNode } from "react";
import Markdown, { type Options } from "react-markdown";

type Node = {
  type: string;
  children?: Node[];
  position?: { start: { offset?: number } };
};
// These give a meaning to words anywhere else in the text.
const reaches = (node: Node): boolean =>
  node.type === "definition" ||
  node.type === "footnoteDefinition" ||
  !!node.children?.some(reaches);

const item = /^(?:[-+*]|\d+[.)])(?:\s|$)/;
// Whether everything before this block is finished, however the text goes on.
function apart(text: string, at: number, before: Node, block: Node) {
  // Without an empty line in between, a table can still take the line above.
  if (!/\n[ \t]*\r?\n[ \t]*$/.test(text.slice(0, at))) return false;
  // A blank line ends a GFM table regardless of how the next line grows.
  if (before.type === "table") return true;
  // Its first line has to be whole. “2” can still become “2. ”, which goes on
  // with the list above.
  if (text.indexOf("\n", at) < 0) return false;
  // A line of a list that looks like the head of a table until that one breaks.
  if (block.type !== "list" && item.test(text.slice(at, at + 12))) return false;
  // What follows an indented block is read a little differently there.
  return (
    before.type !== "code" ||
    /^[`~]/.test(text.slice(before.position?.start.offset))
  );
}

// Reads Markdown that grows at its end, as a reply does while it is written.
// Blocks that can't change any more are kept as they were drawn, and only the
// rest is read again. The result is always what reading the whole text gives.
export function growing(options: Omit<Options, "children">) {
  // The kept blocks: their source, and what they look like.
  let source = "",
    kept: ReactNode[] = [],
    elements = 0;
  // Something reaches across blocks, so this text is always read whole.
  let whole = false,
    last = "";
  let blocks: Node[] = [];
  const remarkPlugins: Options["remarkPlugins"] = [
    ...(options.remarkPlugins ?? []),
    () => (tree: Node) => {
      blocks = tree.children ?? [];
    },
  ];
  function read(text: string): ReactNode[] {
    const { children } = Markdown({
      ...options,
      remarkPlugins,
      children: text,
    }).props as { children?: ReactNode };
    if (children === undefined) return [];
    return Array.isArray(children) ? children : [children];
  }
  // Counts through the whole text, so a block is the same one on the page
  // before and after it is kept.
  function numbered(nodes: ReactNode[], from: number) {
    let n = from;
    return nodes.map((node) =>
      isValidElement(node) ? cloneElement(node, { key: n++ }) : node,
    );
  }
  return (text: string): ReactNode[] => {
    if (!text.startsWith(source) || (whole && !text.startsWith(last))) {
      source = "";
      kept = [];
      elements = 0;
      whole = false;
    }
    last = text;
    if (whole) return numbered(read(text), 0);
    const rest = text.slice(source.length);
    // Markdown strips a leading byte order mark only at the document start.
    if (rest.startsWith("\ufeff")) return numbered(read(text), 0);
    const drawn = read(rest);
    if (blocks.some(reaches)) {
      whole = true;
      source = "";
      kept = [];
      elements = 0;
      return rest === text ? numbered(drawn, 0) : numbered(read(text), 0);
    }
    const nodes = numbered(drawn, elements);
    const before = kept;
    const all =
      before.length && drawn.length
        ? [...before, "\n", ...nodes]
        : [...before, ...nodes];
    // Every block is one thing on the page, with a line break between two.
    if (drawn.length === blocks.length * 2 - 1)
      for (let i = blocks.length - 1; i > 0; i--) {
        const at = blocks[i].position?.start.offset;
        if (at === undefined || !apart(rest, at, blocks[i - 1], blocks[i]))
          continue;
        const done = nodes.slice(0, i * 2 - 1);
        source = text.slice(
          0,
          source.length + rest.lastIndexOf("\n", at - 1) + 1,
        );
        kept = before.length ? [...before, "\n", ...done] : done;
        elements += done.filter((node) => isValidElement(node)).length;
        break;
      }
    return all;
  };
}
