import { plain } from "./plain.ts";
import { included } from "../controller/providers.ts";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { step, stuck, teamwork, type Team } from "./presence.ts";
import type { Roster } from "./bots.tsx";
type Bot = Roster["bots"][number];
export type TeamWork = {
  bots: Bot[];
  face: (bot: string) => ReactNode;
  act: (body: object) => Promise<boolean>;
  busy: boolean;
  error: string;
  remaining: number | null;
  jump: (bot: string, run: string) => void;
};
const named = (bots: Bot[]) => (id: string) =>
  bots.find((b) => b.id === id)?.name ?? "Removed bot";

// One row per part, shared by the chat and Activity. A row with a reply opens
// it in that bot's chat.
function Steps({
  team,
  work: { bots, face, act, busy, remaining, jump },
  summary,
}: {
  team: Team;
  work: TeamWork;
  summary?: boolean;
}) {
  const name = named(bots);
  const { state } = teamwork(team, name);
  const open = ["active", "paused", "attention"].includes(state);
  const last = team.steps.length - 1;
  return (
    <ol className="team-steps">
      {team.steps.map((s, i) => {
        if (i === last && !summary) return null;
        const who = i === last ? "Summary" : name(s.bot);
        const status = step(team, i, name);
        const text = (
          <>
            {i < last && face(s.bot)}
            <b>{who}</b>
            <small data-problem={stuck(s.status) || undefined}>{status}</small>
            {i < last && <span>{plain(s.text, 400)}</span>}
          </>
        );
        return (
          <li key={i}>
            {s.run ? (
              <button
                className="team-step"
                aria-label={who + " · " + status}
                title={i === last ? "Show the final reply" : "Open in " + who}
                onClick={() => jump(s.bot, s.run!)}
              >
                {text}
                <ArrowUpRight />
              </button>
            ) : (
              <div className="team-step">{text}</div>
            )}
            {open && stuck(s.status) && (
              <button
                className="team-retry"
                disabled={busy || remaining === 0}
                onClick={() =>
                  void act({ op: "retryTeam", id: team.id, run: s.run })
                }
              >
                Try again
              </button>
            )}
            {team.state === "paused" &&
              i < last &&
              (!s.run || stuck(s.status)) && (
                <select
                  aria-label={"Reassign step " + (i + 1)}
                  value=""
                  disabled={busy}
                  onChange={(event) =>
                    void act({
                      op: "reassignTeam",
                      id: team.id,
                      index: i,
                      run: s.run,
                      previous: s.bot,
                      target: event.target.value,
                    })
                  }
                >
                  <option value="" disabled>
                    Reassign…
                  </option>
                  {bots
                    .filter(
                      (b) =>
                        included(b.auth) &&
                        b.id !== s.bot &&
                        b.id !== team.steps[last].bot,
                    )
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                </select>
              )}
          </li>
        );
      })}
      {open && remaining === 0 && team.steps.some((s) => stuck(s.status)) && (
        <li>
          <small>
            Today’s delegation allowance is used up. Try again after midnight
            UTC.
          </small>
        </li>
      )}
    </ol>
  );
}

function Controls({ team, work }: { team: Team; work: TeamWork }) {
  const { act, busy } = work;
  const paused = team.state === "paused";
  return (
    <div className="team-controls">
      <button
        disabled={busy}
        title={
          paused
            ? "Start the waiting parts"
            : "Let current work finish and hold the rest"
        }
        onClick={() =>
          void act({ op: paused ? "resumeTeam" : "pauseTeam", id: team.id })
        }
      >
        {paused ? "Resume team" : "Pause team"}
      </button>
      <button
        disabled={busy}
        title="Cancel unfinished work"
        onClick={() => void act({ op: "stopTeam", id: team.id })}
      >
        Stop team
      </button>
    </div>
  );
}

// Activity shows the plan in full while it needs watching, then folds it away.
export function TeamProgress({ team, work }: { team: Team; work: TeamWork }) {
  const { state, label, count } = teamwork(team, named(work.bots));
  if (state === "done" || state === "stopped")
    return (
      <details className="team-progress">
        <summary>
          <div>
            <span className="team-goal">{plain(team.goal, 400)}</span>
            <small role="status">
              {state === "done" ? "Completed" : "Stopped"} · {count}
            </small>
          </div>
          <ChevronRight />
        </summary>
        <Steps summary {...{ team, work }} />
      </details>
    );
  return (
    <div className="team-progress">
      <span role="status">
        {state === "active" ? "In progress" : label} · {count}
      </span>
      <small className="team-goal">{plain(team.goal, 400)}</small>
      <Steps summary {...{ team, work }} />
      <Controls {...{ team, work }} />
    </div>
  );
}

// The same plan under the message that asked for it. A part that stalled opens
// the list, because the reply can't arrive until someone decides.
export function TeamNote({
  team,
  work,
  covered,
}: {
  team: Team;
  work: TeamWork;
  covered?: boolean;
}) {
  const { state, label, count } = teamwork(team, named(work.bots));
  const [open, expand] = useState(state === "attention");
  useEffect(() => expand(state === "attention"), [state]);
  if (covered && !work.error && (state === "active" || state === "done"))
    return null;
  return (
    <details
      className="team-note"
      open={open}
      onToggle={(e) => expand(e.currentTarget.open)}
    >
      <summary data-state={state}>
        <ChevronRight />
        {/* The progress line below already names everyone at work. */}
        {state === "active" ? "Team" : label} · {count}
      </summary>
      <Steps
        summary={stuck(team.steps.at(-1)?.status ?? "")}
        {...{ team, work }}
      />
      {["attention", "paused"].includes(state) && (
        <Controls {...{ team, work }} />
      )}
      {open && work.error && <small role="alert">{work.error}</small>}
    </details>
  );
}
