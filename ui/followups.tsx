import { plain } from "./plain.ts";
import { repeatedSchedule, type Proposal } from "../controller/actions.ts";
import { useEffect, useState } from "react";
import { api } from "./bots.tsx";
import { repeat } from "./repeat.ts";
import { unless } from "./thread.ts";
const lost = "Couldn’t load queued replies.";
type Followup = { id: string; prompt: string; blocked: boolean };
export function Followups({
  bot,
  refresh,
  busy,
  edit,
  teach,
  schedule,
}: {
  bot: string;
  refresh: number;
  busy: boolean;
  schedule?: (plan: Proposal) => void;
  teach: (text: string) => void;
  edit: (text: string) => void;
}) {
  const [hint, suggest] = useState<{
    id: string;
    note: string;
    uses: number;
    times?: string[];
  }>();
  useEffect(() => {
    let active = true;
    if (!busy)
      void api("followups", bot, { op: "suggest" })
        .then((r) => {
          if (active) suggest(r.suggestion);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [bot, busy]);
  const [items, set] = useState<Followup[]>([]),
    [error, fail] = useState("");
  useEffect(() => {
    let active = true;
    const read = async () => {
      try {
        const result = await api("followups", bot, { op: "list" });
        if (!active) return;
        set(unless(result.items));
        fail((old) => (old === lost ? "" : old));
      } catch {
        if (active) fail(lost);
      }
    };
    void read();
    const stop = repeat(read, 3000);
    return () => {
      active = false;
      stop();
    };
  }, [bot, refresh, busy]);
  async function remove(item: Followup, restore: boolean) {
    try {
      await api("followups", bot, { op: "cancel", id: item.id });
      set((prev) => prev.filter((i) => i.id !== item.id));
      if (restore) edit(item.prompt);
    } catch {
      fail("Already dispatched or removed. Check this conversation.");
    }
  }
  const proposal =
    hint?.times && schedule
      ? repeatedSchedule(hint.note, hint.times)
      : undefined;
  return (
    <>
      {hint && !busy && !items.length && (
        <div className="action-card">
          <small>You’ve asked {hint.uses} times. Save this as a task?</small>
          <span>{plain(hint.note)}</span>
          <button
            onClick={() => {
              teach(hint.note);
              suggest(undefined);
            }}
          >
            Review task
          </button>
          {proposal && schedule && (
            <button
              onClick={() => {
                schedule(proposal);
                suggest(undefined);
              }}
            >
              Review {proposal.days.length === 1 ? "weekly" : "daily"} routine ·{" "}
              {proposal.time}
            </button>
          )}
          <button
            onClick={() =>
              void api("followups", bot, { op: "dismiss", id: hint.id })
                .then(() => suggest(undefined))
                .catch(() => fail("Couldn’t dismiss suggestion."))
            }
          >
            Dismiss
          </button>
        </div>
      )}
      {items.map((i) => (
        <div key={i.id} className="action-card">
          <small>{i.blocked ? "Review before sending" : "Queued"}</small>
          <span>{i.prompt}</span>
          <button onClick={() => remove(i, true)}>Edit</button>
          <button onClick={() => remove(i, false)}>Cancel</button>
        </div>
      ))}
      {error && <small>{error}</small>}
    </>
  );
}
