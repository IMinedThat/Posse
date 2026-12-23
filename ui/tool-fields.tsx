import type { Field, Values } from "../controller/tool-form.ts";

// The boxes a connected tool needs, drawn the same in Marketplace and chat.
export function ToolFields({
  fields,
  values,
  set,
  disabled,
}: {
  fields: Field[];
  values: Values;
  set: (values: Values) => void;
  disabled?: boolean;
}) {
  const box = (f: Field) => {
    const value = values[f.key] ?? "";
    const change = (text: string) => set({ ...values, [f.key]: text });
    if (f.kind === "check")
      return (
        <label key={f.key} className="tool-check">
          <input
            type="checkbox"
            disabled={disabled}
            checked={value === "yes"}
            onChange={(e) => change(e.target.checked ? "yes" : "")}
          />
          {f.label}
        </label>
      );
    return (
      <label key={f.key}>
        {f.label}
        {!f.required && " (optional)"}
        {f.kind === "choice" ? (
          <select
            disabled={disabled}
            value={value}
            onChange={(e) => change(e.target.value)}
          >
            <option value="">Choose</option>
            {f.choices!.map((choice) => (
              <option key={choice}>{choice}</option>
            ))}
          </select>
        ) : (
          <input
            type={
              f.kind === "day"
                ? "date"
                : f.kind === "number"
                  ? "number"
                  : "text"
            }
            step={f.kind === "number" ? "any" : undefined}
            disabled={disabled}
            maxLength={300}
            value={value}
            placeholder={
              f.hint ?? (f.kind === "list" ? "Separate with commas" : undefined)
            }
            onChange={(e) => change(e.target.value)}
          />
        )}
      </label>
    );
  };
  const needed = fields.filter((f) => f.required),
    rest = fields.filter((f) => !f.required);
  // A long list of extras stays out of the way until it's wanted.
  const tuck = rest.length > 2;
  return (
    <div className="tool-fields">
      {!fields.length && <small>Nothing to fill in.</small>}
      {(tuck ? needed : fields).map(box)}
      {tuck && (
        <details>
          <summary>More choices</summary>
          {rest.map(box)}
        </details>
      )}
    </div>
  );
}
