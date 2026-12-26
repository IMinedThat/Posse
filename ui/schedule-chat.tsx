import { routineRequest } from "../controller/routine-triggers.ts";
import { Review, timing, RunHistory } from "./routine-review.tsx";
import { useState } from "react";
import { api } from "./bots.tsx";
import { cadence, clock, day, outcome } from "../controller/cadence.ts";
import {
  moveRequest,
  movePreview,
  nextWall,
  tooLate,
  type Proposal,
} from "../controller/actions.ts";
export type Pending = Proposal & {
  id: string;
  wall?: string;
  zone: string;
  source: string;
  mail?: { binding: string; address: string; sender: string } | null;
  team?: { names: string[]; binding: string };
};
export function pending(p: Proposal, source: string): Pending {
  return {
    ...p,
    id: crypto.randomUUID(),
    source,
    wall: nextWall(p),
    zone: p.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}
export function ScheduleChat({
  bot,
  plan,
  connect,
  refresh,
  cancel,
  done,
}: {
  bot: string;
  plan: Pending;
  connect: () => void;
  refresh: () => void;
  cancel: () => void;
  done: (receipt: { text: string; run?: string }) => void;
}) {
  const [busy, set] = useState(false),
    [error, fail] = useState("");
  const quiet =
    !!plan.days.length &&
    /only (?:if|when) (?:this chat changes|there are new messages in this chat)/i.test(
      plan.prompt,
    );
  const when = plan.wall
    ? cadence({ ...plan, wall: plan.wall, daily: !!plan.days.length })
    : "";
  return (
    <>
      {/* A bot can offer one too, right under what it said. */}
      {plan.source && <p className="mine">{plan.source}</p>}
      <div className="action-card">
        {plan.problem ? (
          <span>{plan.problem}</span>
        ) : !plan.prompt ? (
          <span>What should I do?</span>
        ) : !plan.wall ? (
          <span>
            {tooLate(plan)
              ? "That time has already passed. When should I do it?"
              : "When should I do that?"}
          </span>
        ) : plan.mail === null ? (
          <>
            <small>
              This needs an incoming mail address for this bot. Configure a
              signed forwarding source in Inbox, then check again.
            </small>
            <button onClick={connect}>Open Inbox</button>
            <button onClick={refresh}>Check again</button>
          </>
        ) : (
          <>
            <b>{plan.prompt}</b>
            {plan.prompt.startsWith("Follow this procedure") && (
              <small>
                This runs a saved copy as a local prompt. It won’t replay
                clicks, access websites or change files.
              </small>
            )}
            {plan.mail && (
              <small>
                Include up to ten new pending previews from {plan.mail.sender}{" "}
                to {plan.mail.address}, 120 characters each. Skip empty checks.
                This only uses signed mail received in Posse. It cannot read
                your provider’s mailbox.
              </small>
            )}
            {plan.team && (
              <small>
                Each run shares the assignment with {plan.team.names.join(", ")}
                . Their replies return here. Uses your local team allowance.
              </small>
            )}
            {quiet && (
              <small>
                Skip without running the model if this chat has no new completed
                messages.
              </small>
            )}
            <span>{when}</span>
            <small>
              {plan.days.length || plan.minutes
                ? "Starts " +
                  day(plan.wall) +
                  (plan.minutes ? " at " + clock(plan.wall) : "") +
                  " · "
                : ""}
              {plan.zone}
              {plan.until_day ? " · through " + day(plan.until_day) : ""}
              {plan.minutes ? " · local clock intervals" : ""}
            </small>
            <small>
              Replies arrive here while Posse is running. This doesn’t grant
              access to apps or accounts.
            </small>
            <button
              className="white"
              disabled={busy}
              onClick={async () => {
                set(true);
                try {
                  const { run, result } = await api("routines", bot, {
                    op: "save",
                    confirm: true,
                    team: plan.team?.binding,
                    minutes: plan.minutes,
                    until_day: plan.until_day,
                    reminder: !!plan.reminder,
                    mail: plan.mail?.binding,
                    changes_only: quiet,
                    id: plan.id,
                    wall: plan.wall,
                    zone: plan.zone,
                    name: plan.prompt.slice(0, 80),
                    prompt: plan.prompt,
                    daily: !!plan.days.length,
                    days:
                      plan.days.length && plan.days.length < 7
                        ? plan.days
                        : null,
                    enabled: true,
                  });
                  done({
                    run,
                    text: result ? outcome(result) : "Scheduled · " + when,
                  });
                } catch {
                  fail(
                    "Check Activity before retrying. Make sure the time is in the future.",
                  );
                  set(false);
                }
              }}
            >
              Confirm schedule
            </button>
          </>
        )}
        <button disabled={busy} onClick={cancel}>
          Cancel
        </button>
        {error && <small role="alert">{error}</small>}
      </div>
    </>
  );
}

import { useEffect } from "react";
import type { Schedule } from "./routines.tsx";
export function routineCommand(text: string) {
  const move = moveRequest(text);
  if (move) return move;
  const match =
    /^(?:hey[, ]+)?(?:please )?(test|pause|resume|delete|skip|remove|stop) (?:my |the |that )?(?:routine|schedule|reminder)\b[: ]*(.*)$/i.exec(
      text.trim(),
    );
  if (!match) return routineRequest(text);
  return {
    action: match[1].toLowerCase(),
    query: match[2]
      .replace(/[.?!]+$/, "")
      .trim()
      .toLowerCase(),
  };
}
const past: Record<string, string> = {
  delete: "deleted",
  resume: "resumed",
  skip: "skips its next run",
  pause: "paused",
};
export function ManageSchedule({
  bot,
  source,
  close,
}: {
  bot: string;
  source: string;
  close: (done?: { text: string; run?: string; previous?: Schedule }) => void;
}) {
  const command = routineCommand(source)!;
  if (
    command.action === "edit" ||
    command.action === "merge" ||
    command.action === "event"
  ) {
    const request = routineRequest(source)!;
    return <Review {...{ bot, source, close, request }} />;
  }
  return <ChangeSchedule {...{ bot, source, close }} />;
}
function ChangeSchedule({
  bot,
  source,
  close,
}: Parameters<typeof ManageSchedule>[0]) {
  const [check, checked] = useState<{
    id: string;
    times: string[];
    issue: string;
    enabled: boolean;
  }>();
  const move = moveRequest(source);
  const command = routineCommand(source)!;
  const action = command.action,
    query = "query" in command ? command.query : "";
  const [result, set] = useState<Schedule[]>(),
    [error, fail] = useState(""),
    [busy, lock] = useState(false);
  useEffect(() => {
    let active = true;
    api("routines", bot, { op: "list" })
      .then((data) => {
        if (!active) return;
        const matches: Schedule[] = data.routines.filter((r: Schedule) =>
          r.name.toLowerCase().includes(query),
        );
        const exact = matches.filter((r) => r.name.toLowerCase() === query);
        const recent =
          !query &&
          /\b(that|it)\b/i.test(source) &&
          data.recent &&
          matches.find((r) => r.id === data.recent);
        set(recent ? [recent] : exact.length ? exact : matches);
      })
      .catch(() => fail("Couldn’t load schedules."));
    return () => {
      active = false;
    };
  }, [bot, query, source]);
  async function apply(r: Schedule) {
    lock(true);
    try {
      if (action === "test") {
        const preview = await api("routines", bot, {
          op: "test",
          id: r.id,
          revision: r.revision,
        });
        checked({ ...preview, id: r.id });
        lock(false);
        return;
      }
      const op =
        action === "remove" || action === "delete"
          ? "delete"
          : action === "resume"
            ? "resume"
            : action === "skip"
              ? "skip"
              : move
                ? "save"
                : "pause";
      const preview = movePreview(r, move);
      if (move && !preview) throw Error();
      const receipt = await api("routines", bot, {
        ...r,
        ...preview,
        enabled: move ? r.enabled : action === "resume",
        op,
        chat: source,
      });
      const after = preview && { ...r, ...preview };
      close({
        run: receipt.run,
        text: receipt.result
          ? outcome(receipt.result)
          : r.name +
            (move?.skip
              ? " skips tomorrow"
              : after
                ? " moved to " + cadence(after)
                : " " + past[op]),
        previous: receipt.revision
          ? { ...r, revision: receipt.revision }
          : undefined,
      });
    } catch {
      fail("This schedule changed or its time has passed. Check Activity.");
      lock(false);
    }
  }
  return (
    <>
      <p className="mine">{source}</p>
      <div className="action-card">
        <span>
          {!result
            ? error
              ? ""
              : "Checking schedules…"
            : !result.length
              ? "I couldn’t find that routine."
              : result.length > 1
                ? "Which routine?"
                : action === "test"
                  ? "Check without running or sending"
                  : "Confirm this change"}
        </span>
        {result?.map((r) => {
          const after = movePreview(r, move);
          return (
            <div className="choice" key={r.id}>
              <b>{r.name}</b>
              <small>{timing(r)}</small>
              {move && (
                <small>
                  {after
                    ? "→ " + cadence({ ...r, ...after })
                    : "Choose a future time and at least one valid day."}
                </small>
              )}
              {!!after?.exceptions?.length && (
                <small>Skipping {after.exceptions.join(", ")}</small>
              )}
              <button
                className="white"
                disabled={
                  busy ||
                  (!!move && !after) ||
                  (!!r.on_event &&
                    !r.fallback &&
                    (!!move || action === "skip")) ||
                  (action === "resume" && r.enabled) ||
                  (["pause", "stop", "skip"].includes(action) && !r.enabled)
                }
                onClick={() => apply(r)}
              >
                {action === "test" ? "Test routine" : "Confirm " + action}
              </button>
              {check?.id === r.id && (
                <div role="status">
                  <small>
                    {check.enabled ? "Enabled" : "Paused"} ·{" "}
                    {check.issue || "Local checks passed"}. No messages sent.
                  </small>
                  {check.times.map((t) => (
                    <small key={t}>
                      {new Date(t).toLocaleString(undefined, {
                        timeZone: r.zone,
                        timeZoneName: "short",
                      })}
                    </small>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        <button disabled={busy} onClick={() => close()}>
          Cancel
        </button>
        {error && <small role="alert">{error}</small>}
      </div>
    </>
  );
}

// What just happened to a schedule, where the request was made. The controller
// keeps it as a turn in the chat. An older one doesn't, so without a turn this
// lasts until the next message.
export type ScheduleReceipt = {
  bot: string;
  run?: string;
  after?: string;
  source: string;
  text: string;
  previous?: Schedule;
};
export function ScheduleNote({
  receipt: { bot, run, previous } = { bot: "", source: "", text: "" },
  text,
  detail,
  conversation,
  view,
  undone,
}: {
  receipt?: ScheduleReceipt;
  text: string;
  detail?: string;
  conversation?: string;
  view: () => void;
  undone: () => void;
}) {
  let note;
  try {
    if (detail) note = JSON.parse(detail);
  } catch {}
  const label =
    note?.op === "watching"
      ? "Watching · " + note.name
      : note?.op === "merged"
        ? "Merged · " + note.name
        : text;
  const [state, set] = useState(previous ? "ready" : "kept");
  useEffect(() => {
    if (state !== "ready") return;
    const timer = setTimeout(() => set("kept"), 15000);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <div className="outcome schedule-receipt">
      <small role="status">
        {state === "failed"
          ? "Schedule changed or time passed."
          : state === "undone"
            ? "Schedule change undone"
            : label}
      </small>
      {previous && ["ready", "busy"].includes(state) && (
        <button
          disabled={state === "busy"}
          onClick={async () => {
            set("busy");
            try {
              await api("routines", bot, {
                ...previous,
                op: "save",
                undo: run,
              });
              set("undone");
              undone();
            } catch {
              set("failed");
            }
          }}
        >
          Undo schedule change
        </button>
      )}
      <button onClick={view}>View in Activity</button>
      {conversation && note?.id && note.op !== "deleted" && (
        <RunHistory
          bot={conversation}
          id={note.id}
          jump={(run) => {
            const turn = document.getElementById("turn-" + run);
            if (turn) {
              turn.focus();
              turn.scrollIntoView({ block: "center" });
            } else view();
          }}
        />
      )}
    </div>
  );
}
