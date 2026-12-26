import { useState } from "react";
export const swatches = {
  Pearl: "#fafafa",
  Slate: "#92949c",
  Rose: "#ff477f",
  Coral: "#ff6458",
  Ember: "#e4774f",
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
  brief,
  original,
}: {
  // The avatar's own color, offered as a first dot. It is chosen by its name
  // and not by its value, so it follows the avatar to another shape.
  original?: string;
  // One row: the named colors, then a dot for any other.
  brief?: boolean;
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
  const other = (
    <input
      aria-label="Custom color"
      title="Any color"
      type="color"
      data-picked={
        (color && !Object.values(swatches).includes(color)) || undefined
      }
      value={color ?? "#9571ff"}
      onChange={(e) => custom(e.target.value)}
    />
  );
  return (
    <div className="palette" role="group" aria-label="Avatar color">
      <div>
        {original && (
          <button
            type="button"
            className="own-color"
            title="Its own color"
            aria-label="Its own color"
            aria-pressed={!color}
            style={{ background: original }}
            onClick={() => change(null)}
          />
        )}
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
        {brief && other}
      </div>
      {!brief && (
        <div>
          {other}
          <input
            aria-label="Hex color"
            key={color}
            placeholder="#RRGGBB"
            defaultValue={color ?? ""}
            maxLength={7}
            pattern="#[a-fA-F0-9]{6}"
            onChange={(e) => {
              if (/^#[a-f0-9]{6}$/i.test(e.target.value))
                custom(e.target.value);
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
      )}
    </div>
  );
}
