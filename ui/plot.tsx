import { useState } from "react";
export function points(source: string) {
  if (source.length > 8000) return;
  try {
    const input = JSON.parse(source);
    if (!Array.isArray(input) || !input.length || input.length > 40) return;
    const rows: { label: string; value: number }[] = [];
    for (const point of input) {
      if (
        typeof point?.label !== "string" ||
        point.label.length > 80 ||
        !Number.isFinite(point.value) ||
        point.value < 0
      )
        return;
      rows.push({ label: point.label, value: point.value });
    }
    return rows;
  } catch {
    return;
  }
}
export function Plot({ source }: { source: string }) {
  const rows = points(source),
    [raw, show] = useState(false);
  if (!rows) return <code>{source}</code>;
  const max = Math.max(...rows.map((p) => p.value)) || 1;
  return (
    <span style={{ display: "grid", gap: 6, fontFamily: "system-ui" }}>
      {raw
        ? source
        : rows.map((row, i) => (
            <span key={i} style={{ display: "grid", gap: 4 }}>
              {row.label} · {row.value.toLocaleString()}
              <span
                style={{
                  width: 100 * (row.value / max) + "%",
                  background: "currentColor",
                  height: 6,
                  borderRadius: 4,
                }}
              />
            </span>
          ))}
      <button type="button" onClick={() => show(!raw)}>
        {raw ? "Show chart" : "Show values"}
      </button>
    </span>
  );
}
