import { ArrowUpRight, Inbox, MessageCircleQuestion } from "lucide-react";
import type { ReactNode } from "react";
import { Activity, type Schedule } from "./routines.tsx";
import type { Task } from "./tasks.tsx";
import type { Team } from "./presence.ts";
import { TeamProgress, type TeamWork } from "./team.tsx";

export type Decision = { id: string; title: string; detail: string };

// Decisions first, then what is running or planned, then history. Groups with
// nothing to show leave no heading behind.
export function ActivityPane({
  bot,
  team,
  work,
  inbox,
  latest,
  decisions,
  decide,
  computer,
  show,
  jump,
  reveal,
  edit,
}: {
  bot: string;
  team?: Team;
  work: TeamWork;
  inbox: number;
  latest: string;
  decisions: Decision[];
  decide: (decision: Decision) => void;
  computer?: ReactNode;
  show: (modal: string) => void;
  jump: (task: Task) => void;
  reveal: () => void;
  edit: (schedule?: Schedule) => void;
}) {
  const open = !!team && ["active", "paused"].includes(team.state);
  const progress = team && (
    <>
      <h5>Team activity</h5>
      <TeamProgress {...{ team, work }} />
    </>
  );
  return (
    <>
      <button
        className="mail-link"
        title="Inbox"
        aria-label="Inbox"
        onClick={() => show("Inbox")}
      >
        <Inbox />
        {inbox || null}
      </button>
      {decisions.map((d) => (
        <button key={d.id} className="decision" onClick={() => decide(d)}>
          <MessageCircleQuestion />
          <span>
            {d.title}
            <small>{d.detail}</small>
          </span>
          <ArrowUpRight />
        </button>
      ))}
      {open && progress}
      {work.error && <small role="alert">{work.error}</small>}
      <Activity {...{ bot, latest, jump, reveal, edit }}>
        {computer}
        {!open && progress}
      </Activity>
    </>
  );
}
