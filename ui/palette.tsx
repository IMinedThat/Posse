import { useState } from "react";
const swatches = {
  Pearl: "#fafafa",
  Slate: "#92949c",
  Rose: "#ff477f",
  Coral: "#ff6458",
  Apricot: "#ff9739",
  Honey: "#ffbf33",
  Mint: "#39da99",
  Lagoon: "#27c5be",
  Sky: "#4aa8fa",
  Iris: "#9571ff",
  Lilac: "#d597fc",
  Clay: "#b58050",
};
export function Palette({
  color,
  change,
}: {
  color?: string | null;
  change: (c: string | null) => void;
}) {
  const [recent, set] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.avatarColors)
        .filter(
          (c: unknown) => typeof c === "string" && /^#[a-f0-9]{6}$/i.test(c),
        )
        .slice(0, 4);
    } catch {
      return [];
    }
  });
  function custom(value: string) {
    change(value);
    const next = [value, ...recent.filter((c) => c !== value)].slice(0, 4);
    set(next);
    try {
      localStorage.avatarColors = JSON.stringify(next);
    } catch {}
  }
  return (
    <div className="palette" role="group" aria-label="Avatar color">
      <div>
        {Object.entries(swatches).map(([name, value]) => (
          <button
            type="button"
            key={value}
            title={name}
            aria-label={name}
            aria-pressed={color === value}
            style={{ background: value }}
            onClick={() => change(value)}
          />
        ))}
      </div>
      <div>
        <input
          aria-label="Custom color"
          type="color"
          value={color ?? "#9571ff"}
          onChange={(e) => custom(e.target.value)}
        />
        <input
          aria-label="Hex color"
          key={color}
          placeholder="#RRGGBB"
          defaultValue={color ?? ""}
          maxLength={7}
          pattern="#[a-fA-F0-9]{6}"
          onChange={(e) => {
            if (/^#[a-f0-9]{6}$/i.test(e.target.value)) custom(e.target.value);
          }}
        />
        {recent.map((c) => (
          <button
            key={c}
            type="button"
            style={{ background: c }}
            aria-label={"Recent " + c}
            onClick={() => change(c)}
          />
        ))}
        <button type="button" onClick={() => change(null)}>
          Reset
        </button>
      </div>
    </div>
  );
}
