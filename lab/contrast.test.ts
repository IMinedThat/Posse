import { test } from "node:test";
import assert from "node:assert/strict";
import { eyeColor } from "../ui/contrast.ts";

test("avatar eyes maintain at least 4.5:1 across all 24-bit tints", () => {
  const values = Array.from({ length: 256 }, (_, i) =>
    i <= 10 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4,
  );
  const bytes = values.map((_, i) => i.toString(16).padStart(2, "0"));
  for (let r = 0; r < 256; r++)
    for (let g = 0; g < 256; g++) {
      const prefix = "#" + bytes[r] + bytes[g];
      const base = 0.05 + values[r] * 0.2126 + values[g] * 0.7152;
      for (let b = 0; b < 256; b++) {
        const l = base + values[b] * 0.0722;
        const fg = eyeColor(prefix + bytes[b]);
        const ratio = fg === "#fff" ? 1.05 / l : l / 0.05;
        if (ratio < 4.5)
          assert.fail(prefix + bytes[b] + " had insufficient contrast");
      }
    }
});
