import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { official } from "../controller/official.ts";
import { apps } from "../controller/app-catalog.ts";
import { marks } from "../ui/connector-logos.tsx";

test("the catalog has local artwork or an explicit fallback", () => {
  // Use a local glyph or a letter where there is no artwork with clear rights.
  const plain = [
    "Granola",
    "Wispr Flow",
    "Fathom",
    "Pipedrive",
    "Splitwise",
    "Microsoft To Do",
    "YNAB",
  ];
  const names = [...official, ...apps]
    .map(({ name }) => name)
    .filter((name) => !plain.includes(name));
  names.push("Microsoft Learn", "OpenAI Docs", "Grafana", "Composio");
  assert.deepEqual(new Set(marks.keys()), new Set(names));
  for (const [name, [viewBox, paths]] of marks) {
    assert.match(viewBox, /^0 0 [1-9]\d* [1-9]\d*$/, name);
    const svg = renderToStaticMarkup(paths);
    assert.match(svg, /<path /, name);
    assert.doesNotMatch(
      svg,
      /<(?!\/?(?:path|g|ellipse|circle)\b)|href=|url\(/i,
      name,
    );
  }
});
