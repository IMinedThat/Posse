import { useEffect, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import type { Identity } from "./live.tsx";

// Every deeper page opens from a row like this one and returns focus to it.
export function PageRow({
  page,
  label = page,
  value,
  icon,
  open,
}: {
  page: string;
  label?: string;
  value?: string;
  icon?: ReactNode;
  open: (page: string) => void;
}) {
  return (
    <button
      type="button"
      className="page-row"
      data-page={page}
      aria-label={value ? label + ", " + value : label}
      onClick={() => open(page)}
    >
      {icon}
      {label}
      <span>{value}</span>
      <ChevronRight />
    </button>
  );
}

const fields = [
  "name",
  "role_label",
  "instructions",
  "avatar",
  "color",
] as const;
export function BotIdentity({
  saved,
  draft,
  edit,
  portrait,
  choices,
  picking,
  pick,
  locked,
  busy,
  error,
  save,
}: {
  saved: Identity;
  draft?: Identity;
  edit: (value?: Identity) => void;
  portrait: (value: Identity) => ReactNode;
  choices: (
    value: Identity,
    change: (patch: Partial<Identity>) => void,
  ) => ReactNode;
  picking: boolean;
  pick: (open: boolean) => void;
  // Offline or sending. A running task is explained on its own.
  locked: boolean;
  busy: boolean;
  error?: string;
  save: (value: Identity) => Promise<boolean>;
}) {
  const [state, set] = useState<"" | "saving" | "saved">("");
  const value = draft ?? saved;
  const changed = fields.filter((f) => (value[f] ?? "") !== (saved[f] ?? ""));
  const dirty = changed.length > 0;
  // The saved identity arrives with the next update. Follow it from there.
  useEffect(() => {
    if (!draft || dirty) return;
    edit(undefined);
    set((s) => (s === "saving" ? "saved" : s));
  }, [draft, dirty]);
  const change = (patch: Partial<Identity>) => {
    set("");
    edit({ ...value, ...patch });
  };
  const stale =
    dirty && state !== "saving" && value.revision !== saved.revision;
  return (
    <form
      className="identity"
      onSubmit={async (e) => {
        e.preventDefault();
        const submitted = {
          ...value,
          name: value.name.trim(),
          instructions: value.instructions.trim(),
        };
        edit(submitted);
        set("saving");
        if (!(await save(submitted))) set("");
      }}
    >
      <fieldset disabled={locked || busy}>
        <button
          type="button"
          className="hero-portrait"
          aria-label="Change avatar"
          aria-expanded={picking}
          onClick={() => pick(!picking)}
        >
          {portrait(value)}
        </button>
        {picking && choices(value, change)}
        <label>
          Name
          <input
            required
            maxLength={40}
            value={value.name}
            onChange={(e) => change({ name: e.target.value })}
          />
        </label>
        <label>
          Role (optional)
          <input
            maxLength={120}
            placeholder="Research, writing, planning"
            title="Other bots match this role when they share work"
            value={value.role_label ?? ""}
            onChange={(e) => change({ role_label: e.target.value })}
          />
        </label>
        <label>
          Instructions
          <textarea
            rows={4}
            maxLength={1200}
            placeholder="What should this bot focus on?"
            value={value.instructions}
            onChange={(e) => change({ instructions: e.target.value })}
          />
        </label>
      </fieldset>
      {busy && <small>Finish the current task before editing this bot.</small>}
      {stale ? (
        <small role="alert">
          This bot changed in another window. Discard to load its details.
        </small>
      ) : (
        error && <small role="alert">{error}</small>
      )}
      {dirty ? (
        <>
          {changed.includes("name") && (
            <small>Previous name · {saved.name}</small>
          )}
          {changed.includes("role_label") && (
            <small>Previous role · {saved.role_label || "Empty"}</small>
          )}
          {changed.includes("instructions") && (
            <small>
              Previous instructions · {saved.instructions || "Empty"}
            </small>
          )}
          <div className="actions">
            <button type="button" onClick={() => edit(undefined)}>
              Discard
            </button>
            <button
              className="white"
              disabled={
                !value.name.trim() ||
                locked ||
                busy ||
                stale ||
                state === "saving"
              }
            >
              Save changes
            </button>
          </div>
        </>
      ) : (
        <small role="status">
          {state === "saved" ? "Saved. Applies to future replies." : ""}
        </small>
      )}
    </form>
  );
}

// Automatic picks also count toward the overall limit, if set.
export function PicksBots({
  limit,
  busy,
  save,
}: {
  limit: number;
  busy: boolean;
  save: (limit: number) => void;
}) {
  return (
    <>
      <label>
        Ask the right bot without being told
        <select
          value={limit}
          disabled={busy}
          onChange={(e) => save(Number(e.target.value))}
        >
          <option value={-1}>Unlimited</option>
          <option value={0}>Never</option>
          {[...new Set([3, 5, 10, limit])]
            .filter((n) => n > 0)
            .sort((a, b) => a - b)
            .map((n) => (
              <option key={n} value={n}>
                Up to {n} {n === 1 ? "time" : "times"} a day
              </option>
            ))}
        </select>
      </label>
      <small>
        Automatic picks count toward the daily limit above. This bot goes by the
        role in each bot’s settings, and asks you if two could do it. The other
        bot gets only the task and can ask about it. It never gets this chat.
        Bots on an API key are left out.
      </small>
    </>
  );
}
