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
