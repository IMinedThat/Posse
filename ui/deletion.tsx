import { useEffect, useState } from "react";
import { api } from "./bots.tsx";

const labels = {
  schedules: "Active routines",
  calendars: "Calendar links",
  devices: "Paired devices",
  sources: "Incoming addresses",
  connectors: "Connectors",
  inbox: "Inbox items",
  attachments: "Attachments",
  files: "Saved files",
  facts: "Linked facts",
  rooms: "Group chats",
};
type Impact = Record<keyof typeof labels, number> & {
  shared: boolean;
  plans: number;
  history: boolean;
  busy: number;
  stoppable?: string;
};
export function DeleteReview({
  bot,
  permanent,
  busy,
  confirm,
  cancel,
}: {
  bot: { id: string; name: string };
  permanent: boolean;
  busy: boolean;
  confirm: (stop?: string, detach?: boolean) => Promise<void>;
  cancel: () => void;
}) {
  const [impact, set] = useState<Impact>(),
    [failed, fail] = useState(false),
    [saving, lock] = useState(false),
    [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    api("bots", bot.id, { op: "impact" })
      .then((data) => {
        if (active) set(data);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [bot.id, attempt]);
  const stop = !permanent && impact?.busy === 1 ? impact.stoppable : undefined;
  const detach = !!(
    permanent &&
    impact &&
    (impact.rooms || impact.history || impact.facts)
  );
  const [approved, allow] = useState(false);
  const problem = failed
    ? "Couldn’t check this bot."
    : !impact
      ? "Checking…"
      : impact.shared
        ? "Release this bot’s shared login first."
        : impact.plans
          ? "Stop the active team plan first."
          : impact.busy && !stop
            ? "Finish or stop active work first."
            : permanent && impact.files
              ? "Save the files elsewhere and clear the chat before erasing this bot."
              : "";
  const rows = impact
    ? Object.entries(labels).filter(
        ([key]) => impact[key as keyof typeof labels],
      )
    : [];
  return (
    <div className="delete-review">
      <p>
        {permanent ? "Erase" : "Delete"} <strong>{bot.name}</strong>
        {permanent ? " forever?" : "?"}
      </p>
      <p>
        {permanent
          ? "This erases the chat, attachments, tasks and local connections, and can’t be undone. It leaves the Linux computer’s home directory in place."
          : "It leaves your list and keeps its chat. Schedules stop, and paired devices, calendar links and incoming addresses are disconnected. You can put it back later from Paused and deleted bots."}
      </p>
      {!!rows.length && impact && (
        <details className="delete-impact">
          <summary>What’s connected</summary>
          {rows.map(([key, label]) => (
            <div key={key}>
              {label} · {impact[key as keyof typeof labels]}
            </div>
          ))}
        </details>
      )}
      {detach && !problem && (
        <label>
          <input
            type="checkbox"
            checked={approved}
            onChange={(event) => allow(event.target.checked)}
          />
          Remove this bot from groups and shared memory. Delete its own facts
          and team plans. Keep existing group replies with the original name and
          copies already in other chats.
        </label>
      )}
      {stop && !problem && (
        <p>
          This also stops its current reply or declines what it is asking for.
          Putting the bot back won’t restart that.
        </p>
      )}
      {problem && <p role="status">{problem}</p>}
      <div className="actions">
        <button disabled={busy || saving} onClick={cancel}>
          Cancel
        </button>
        {problem && problem !== "Checking…" ? (
          <button
            onClick={() => {
              set(undefined);
              fail(false);
              retry((n) => n + 1);
            }}
          >
            Check again
          </button>
        ) : (
          <button
            className="danger"
            disabled={busy || saving || !!problem || (detach && !approved)}
            onClick={async () => {
              lock(true);
              try {
                await confirm(stop, detach && approved);
              } finally {
                lock(false);
              }
            }}
          >
            {permanent
              ? "Erase forever"
              : stop
                ? "Stop and delete"
                : "Delete bot"}
          </button>
        )}
      </div>
    </div>
  );
}
