// Pick the higher-contrast foreground in linear sRGB, including saturated tints.
const linear = Array.from({ length: 256 }, (_, i) => {
  const x = i / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
});

export function eyeColor(hex: string) {
  const digits = hex.slice(1);
  const rgb = parseInt(
    digits.length === 3 ? digits.replace(/./g, "$&$&") : digits,
    16,
  );
  const luminance =
    0.2126 * linear[(rgb >> 16) & 255] +
    0.7152 * linear[(rgb >> 8) & 255] +
    0.0722 * linear[rgb & 255];
  return luminance + 0.05 >= Math.sqrt(0.0525) ? "#000" : "#fff";
}

// A bot's own colour, deepened until white text on it reads at 4.5:1. Black,
// white and gray return nothing, so those bots keep the neutral bubble.
export function bubbleColor(hex: string) {
  const value = parseInt(hex.slice(1), 16);
  const [r, g, b] = [16, 8, 0].map((n) => linear[(value >> n) & 255]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  if (Math.hypot(A, B) < 0.035) return;
  // Lowering lightness alone keeps the hue, unlike mixing in black.
  for (
    let L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
    ;
    L -= 0.01
  ) {
    const x = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
    const y = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
    const z = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
    const color = [
      4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
      -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
      -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z,
    ].map((v) => {
      const c = Math.max(0, Math.min(1, v));
      return Math.round(
        255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055),
      );
    });
    const shade =
      0.2126 * linear[color[0]] +
      0.7152 * linear[color[1]] +
      0.0722 * linear[color[2]];
    if (1.05 / (shade + 0.05) >= 4.5)
      return "#" + color.map((c) => c.toString(16).padStart(2, "0")).join("");
  }
}
