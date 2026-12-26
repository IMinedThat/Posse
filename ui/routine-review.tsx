import { useEffect, useState } from "react";
import { api } from "./bots.tsx";
import { nextWall } from "../controller/actions.ts";
import { cadence } from "../controller/cadence.ts";
import {
  condition,
  describe,
  kinds,
  type Kind,
  type RoutineRequest,
} from "../controller/routine-triggers.ts";
import type { Schedule } from "./routines.tsx";
import "./routine-review.css";

export type Source = { kind: Kind; binding: string; sender?: string };
export function timing(r: Schedule) {
  return r.on_event
    ? describe(r) +
        (r.fallback
          ? " · Otherwise " + cadence(r).toLowerCase() + " · " + r.zone
          : "")
    : cadence(r) + " · " + r.zone;
}
export function EventFields({
  r,
  set,
}: {
  r: Schedule;
  set: (r: Schedule) => void;
}) {
  const rule = r.condition ?? { words: [] };
  return (
    <fieldset className="routine-fields">
      <legend>
        Signed Inbox · {r.on_event === "mail" ? "Forwarded mail" : "Webhook"}
      </legend>
      <label>
        Match
        <select
          value={rule.every ? "all" : "any"}
          onChange={(e) =>
            set({
              ...r,
              condition: { ...rule, every: e.target.value === "all" },
            })
          }
        >
          <option value="any">Any of these phrases</option>
          <option value="all">All of these phrases</option>
        </select>
      </label>
      {(["words", "not"] as const).map((key) => (
        <label key={key}>
          {key === "words" ? "Include" : "Exclude"} · one phrase per line
          <textarea
            rows={2}
            value={rule[key]?.join("\n") ?? ""}
            onChange={(e) =>
              set({
                ...r,
                condition: {
                  ...rule,
                  [key]: e.target.value ? e.target.value.split("\n") : [],
                },
              })
            }
          />
        </label>
      ))}
      <small>
        Up to 10 per box, 80 characters each. Matches whole words regardless of
        case. Leave both blank for every arrival.
      </small>
      <label>
        <input
          type="checkbox"
          checked={!!r.fallback}
          onChange={(e) =>
            set({
              ...r,
              daily: e.target.checked,
              fallback: e.target.checked,
              fallback_prompt: null,
              days: null,
              exceptions: [],
              wall: e.target.checked
                ? nextWall({
                    days: [0, 1, 2, 3, 4, 5, 6],
                    time: "17:00",
                    tomorrow: false,
                    prompt: "Fallback",
                    zone: r.zone,
                  })!
                : r.wall,
            })
          }
        />{" "}
        Run on a schedule if nothing matched
      </label>
      {r.fallback && (
        <>
          <label>
            Next fallback · {r.zone}
            <input
              required
              type="datetime-local"
              value={r.wall}
              onChange={(e) => set({ ...r, wall: e.target.value })}
            />
          </label>
          <label>
            Fallback task · leave blank to repeat the main task
            <textarea
              rows={2}
              maxLength={4000}
              value={r.fallback_prompt ?? ""}
              onChange={(e) =>
                set({ ...r, fallback_prompt: e.target.value || null })
              }
            />
          </label>
        </>
      )}
      <small>{timing(r)}</small>
      <small>
        Each matching message goes to this bot’s model without chat history or
        tools. Only new arrivals count. Inbox items stay unread.
      </small>
    </fieldset>
  );
}

type Edit = RoutineRequest & { action: "edit" | "merge" | "event" };
export function Review({
  request,
  bot,
  source,
  close,
}: {
  request: Edit;
  bot: string;
  source: string;
  close: (done?: { text: string; run?: string; previous?: Schedule }) => void;
}) {
  const [rows, load] = useState<Schedule[]>(),
    [selected, pick] = useState<Schedule[]>([]),
    [draft, set] = useState<Schedule>(),
    [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [sender, from] = useState("");
  const merge = request.action === "merge";
  function select(parts: Schedule[]) {
    pick(parts);
    const first = parts[0];
    if (!first) {
      set(undefined);
      return;
    }
    if (request.action === "edit")
      set({
        ...first,
        name: request.name ?? first.name,
        prompt: request.prompt ?? first.prompt,
      });
    if (request.action === "merge")
      set({
        ...first,
        id: crypto.randomUUID(),
        enabled: true,
        revision: undefined,
        name: (request.into ?? parts.map((r) => r.name).join(" + ")).slice(
          0,
          80,
        ),
        prompt: parts.map((r) => r.prompt).join("\n\n"),
      });
  }
  useEffect(() => {
    let active = true;
    api("routines", bot, { op: "list" })
      .then(
        ({
          routines,
          sources,
        }: {
          routines: Schedule[];
          sources: Source[];
        }) => {
          if (!active) return;
          if (request.action === "event") {
            const p = request.plan,
              f = p.fallback,
              linked = sources?.find((s) => s.kind === p.on_event);
            if (p.problem || !linked) {
              fail(
                p.problem ||
                  "Set up " +
                    kinds[p.on_event] +
                    " in this bot’s Inbox, then ask again.",
              );
              return;
            }
            from(linked.sender || "");
            set({
              id: crypto.randomUUID(),
              name: p.prompt.slice(0, 80),
              prompt: p.prompt,
              enabled: true,
              on_event: p.on_event,
              condition: p.condition,
              event_binding: linked.binding,
              fallback: !!f,
              fallback_prompt: f?.prompt || null,
              zone: f?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
              daily: !!f,
              days: f && f.days.length < 7 ? f.days : null,
              wall: f
                ? (nextWall({ ...f, prompt: p.prompt, tomorrow: false }) ?? "")
                : new Date().toISOString().slice(0, 16),
            });
            load([]);
            return;
          }
          if (request.action === "edit") {
            const matches = routines.filter((r) =>
              r.name.toLowerCase().includes(request.query),
            );
            const exact = matches.filter(
              (r) => r.name.toLowerCase() === request.query,
            );
            const choices = exact.length ? exact : matches;
            load(choices);
            if (choices.length === 1) select(choices);
            return;
          }
          const choices = routines.filter(
            (r) => !r.helpers && !r.mail_digest && !r.reminder,
          );
          load(choices);
          const parts = request.names
            .map((name) =>
              choices.filter(
                (r) => r.name.toLowerCase() === name.toLowerCase(),
              ),
            )
            .filter((group) => group.length === 1)
            .map((group) => group[0]);
          if (
            parts.length === request.names.length &&
            new Set(parts).size === parts.length
          )
            select(parts);
        },
      )
      .catch(() => {
        if (active) fail("Couldn’t load routines. Try again.");
      });
    return () => {
      active = false;
    };
  }, [bot, source]);
  async function confirm(r: Schedule) {
    lock(true);
    fail("");
    try {
      const result = await api("routines", bot, {
        ...r,
        op: merge ? "merge" : "save",
        parts: merge
          ? selected.map(({ id, revision }) => ({ id, revision }))
          : undefined,
        chat: source,
      });
      close({
        text: merge
          ? "Merged · " + r.name
          : request.action === "event"
            ? timing(r)
            : "Updated · " + r.name,
        run: result.run,
        previous:
          request.action === "edit"
            ? { ...selected[0], revision: result.revision }
            : undefined,
      });
    } catch {
      fail(
        "Couldn’t save. Check the Inbox connection, schedule and current version in Activity.",
      );
      lock(false);
    }
  }
  return (
    <>
      <p className="mine">{source}</p>
      <div className="action-card">
        <b>
          {merge
            ? "Merge routines"
            : request.action === "event"
              ? "Start on arrival"
              : "Edit routine"}
        </b>
        {!rows && !error && <small>Loading routines…</small>}
        {merge && (
          <small>
            Choose 2–10 scheduled tasks or routines from the same Inbox source.
            The first selection sets the trigger, fallback and run options. The
            originals will pause and keep their history. Reminders, teams and
            mail digests stay separate.
          </small>
        )}
        {rows &&
          request.action !== "event" &&
          (!rows.length ? (
            <small>No matching routines.</small>
          ) : (
            <div className="routine-fields">
              {rows.map((r) => (
                <label key={r.id}>
                  <input
                    type={merge ? "checkbox" : "radio"}
                    checked={selected.includes(r)}
                    disabled={busy}
                    onChange={(e) =>
                      select(
                        merge
                          ? e.target.checked
                            ? [...selected, r]
                            : selected.filter((s) => s !== r)
                          : [r],
                      )
                    }
                  />{" "}
                  {r.name} · {timing(r)}
                  {!r.enabled ? " · Paused" : ""}
                  <small>{r.prompt}</small>
                </label>
              ))}
            </div>
          ))}
        {draft && (!merge || selected.length >= 2) && (
          <div className="routine-fields">
            <label>
              Name
              <input
                value={draft.name}
                maxLength={80}
                onChange={(e) => set({ ...draft, name: e.target.value })}
              />
            </label>
            <label>
              Task
              <textarea
                rows={4}
                readOnly={!!draft.helpers || draft.mail_digest}
                maxLength={4000}
                value={draft.prompt}
                onChange={(e) => set({ ...draft, prompt: e.target.value })}
              />
            </label>
            {sender && <small>From {sender}</small>}
            {merge && draft.on_event ? (
              <small>
                {timing(draft)}
                {draft.fallback &&
                  " · Fallback task · " +
                    (draft.fallback_prompt || draft.prompt)}
                . Incoming messages go to this bot’s model without chat history
                or tools.
              </small>
            ) : draft.on_event ? (
              <EventFields r={draft} set={set} />
            ) : (
              <small>
                {timing(draft)} · {draft.enabled ? "Enabled" : "Paused"}
                {draft.changes_only ? " · Only with new chat messages" : ""}
                {draft.local_model ? " · " + draft.local_model : ""}
                {draft.until_day ? " · Through " + draft.until_day : ""}
                {draft.exceptions?.length
                  ? " · Skip " + draft.exceptions.join(", ")
                  : ""}
              </small>
            )}
            {draft.prompt.length > 4000 && (
              <small role="alert">Shorten the task to 4,000 characters.</small>
            )}
            {condition(draft.condition) === undefined && (
              <small role="alert">
                Check phrase lengths and remove empty lines.
              </small>
            )}
          </div>
        )}
        {merge &&
          selected.some((s) => s.event_binding !== draft?.event_binding) && (
            <small role="alert">
              Choose tasks on a schedule or from one Inbox connection.
            </small>
          )}
        {draft && (!merge || selected.length >= 2) && (
          <button
            className="white"
            disabled={
              busy ||
              selected.length > 10 ||
              (merge &&
                selected.some(
                  (s) => s.event_binding !== draft.event_binding,
                )) ||
              !draft.name.trim() ||
              !draft.prompt.trim() ||
              draft.prompt.length > 4000 ||
              draft.prompt.trim().startsWith("/") ||
              !draft.wall ||
              condition(draft.condition) === undefined
            }
            onClick={() => confirm(draft)}
          >
            {merge
              ? "Confirm merge"
              : request.action === "edit"
                ? "Confirm edit"
                : "Confirm routine"}
          </button>
        )}
        <button disabled={busy} onClick={() => close()}>
          Cancel
        </button>
        {error && <small role="alert">{error}</small>}
      </div>
    </>
  );
}

type Entry = { run?: string; at: string; status: string; origin: string };
export function RunHistory({
  bot,
  id,
  jump,
}: {
  bot: string;
  id: string;
  jump?: (run: string) => void;
}) {
  const [open, toggle] = useState(false),
    [rows, set] = useState<Entry[]>(),
    [error, fail] = useState(false);
  useEffect(() => {
    if (!open) return;
    let active = true;
    fail(false);
    set(undefined);
    api("routines", bot, { op: "history", id })
      .then(({ history }) => {
        if (active) set(history);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [bot, id, open]);
  return (
    <details
      className="routine-history"
      onToggle={(e) => toggle(e.currentTarget.open)}
    >
      <summary>Run history</summary>
      {error ? (
        <small role="alert">Couldn’t load history. Reopen to retry.</small>
      ) : !rows ? (
        <small>Loading…</small>
      ) : !rows.length ? (
        <small>No runs or checks yet.</small>
      ) : (
        rows.map((h, i) => {
          const text = (
            <>
              {h.origin} · {h.status}
              <small>{new Date(h.at).toLocaleString()}</small>
            </>
          );
          return h.run && jump ? (
            <button key={i} type="button" onClick={() => jump(h.run!)}>
              {text}
            </button>
          ) : (
            <span key={i}>{text}</span>
          );
        })
      )}
    </details>
  );
}
