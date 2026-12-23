import { test } from "node:test";
import assert from "node:assert/strict";
import { bubbleColor, eyeColor } from "../ui/contrast.ts";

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

test("bubbles in a bot's color stay readable with white text", () => {
  const steps = ["00", "33", "66", "99", "cc", "ff"];
  for (const r of steps)
    for (const g of steps)
      for (const b of steps) {
        const color = bubbleColor("#" + r + g + b);
        if (color) assert.equal(whiteRatio(color) >= 4.5, true, color);
        else assert.ok(r === g && g === b, "only neutrals have no color");
      }
  assert.equal(bubbleColor("#fafafa"), undefined);
});
function whiteRatio(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const x = parseInt(hex.slice(i, i + 2), 16) / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.05 + 0.2126 * r + 0.7152 * g + 0.0722 * b);
}
