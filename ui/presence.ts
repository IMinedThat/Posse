// One pure mapping from stored run events to what a person sees. The roster,
// title, inspector and thread all read from here, so they can't disagree.
export type Signal = "" | "review" | "working" | "computer";
export type Presence = { signal: Signal; label: string; stale: boolean };
// What a bot's face shows beyond its mark.
export type Feeling =
  | "asleep"
  | "stuck"
  | "writing"
  // During a voice call.
  | "listening"
  | "talking";
type Turn = {
  status: string;
  detail?: string;
  text?: string;
  computer?: string;
};

export type Team = {
  id: string;
  goal: string;
  state: string;
  steps: {
    bot: string;
    text: string;
    after: number[];
    run?: string;
    status: string;
  }[];
};
export type Teamwork = {
  state: "active" | "paused" | "attention" | "done" | "stopped";
  label: string;
  count: string;
};
const unfinished: Record<string, string> = {
  error: "couldn’t finish",
  cancelled: "was stopped",
  interrupted: "was interrupted",
};
export const stuck = (status: string) => Object.hasOwn(unfinished, status);

// The last step combines the replies, so only the assigned parts are counted.
export function teamwork(team: Team, name: (bot: string) => string): Teamwork {
  const parts = team.steps.slice(0, -1);
  const names = [...new Set(parts.map((s) => name(s.bot)))];
  const all =
    names.length > 1
      ? names.slice(0, -1).join(", ") + " and " + names.at(-1)
      : names.join("");
  const count =
    parts.filter((s) => s.status === "done").length +
    " of " +
    parts.length +
    " done";
  if (
    team.state === "done" ||
    // The final reply can arrive just before the plan is marked done.
    (team.steps.length && team.steps.every((s) => s.status === "done"))
  )
    return { state: "done", label: "Worked with " + all, count };
  if (team.state === "stopped")
    return { state: "stopped", label: "Team stopped", count };
  const blocked = team.steps.filter((s) => stuck(s.status));
  if (blocked.length)
    return {
      state: "attention",
      label:
        blocked.length > 1
          ? blocked.length + " parts didn’t finish"
          : name(blocked[0].bot) + " " + unfinished[blocked[0].status],
      count,
    };
  return team.state === "paused"
    ? { state: "paused", label: "Team paused", count }
    : { state: "active", label: "Working with " + all, count };
}
// A chat request keeps its plan's id. Other plans answer in a turn of their own.
export const planFor = (teams: Team[], turn?: string) =>
  teams.find((t) => t.id === turn || t.steps.at(-1)?.run === turn);
export function step(
  { steps }: Team,
  index: number,
  name: (bot: string) => string,
) {
  const { status, after } = steps[index];
  if (status === "waiting") {
    if (after.some((n) => stuck(steps[n].status))) return "On hold";
    const left = after.filter((n) => steps[n].status !== "done");
    return left.length === 1
      ? "After " + name(steps[left[0]].bot)
      : left.length
        ? "After the others"
        : "Waiting to start";
  }
  return (
    {
      done: "Done",
      running: "Working",
      queued: "Waiting to start",
      error: "Couldn’t finish",
      cancelled: "Stopped",
      interrupted: "Interrupted",
      skipped: "Not started",
    }[status] ?? "Working"
  );
}

const endings: Record<string, string> = {
  error: "Couldn’t reply",
  interrupted: "Reply interrupted",
  expired: "Review expired",
};
const quiet = (value: string) => value.replace(/…$/, "").trim();

// Progress events may name a page title, form label or typed value. Keep the
// kind of step and drop whatever it was applied to.
export function action(detail = "", computer = false) {
  const text = quiet(detail);
  if (!computer) {
    const tool = /^Reading ([\w-]{1,60})$/.exec(text);
    if (tool) return "Reading " + tool[1].replace(/[_-]+/g, " ");
    return text.length <= 72 ? text : "Working";
  }
  if (/^Filling /.test(text)) return "Filling in a field";
  if (/^Checking controls/.test(text)) return "Checking the page";
  const open = /^Opening (.+)$/.exec(text)?.[1];
  if (open)
    return /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(open)
      ? "Opening " + open
      : /^(?:the |a )?(?:browser|chrome|chromium|editor|mousepad|calculator|file manager|files|terminal)$/i.test(
            open,
          )
        ? "Opening " + open
        : "Opening a page";
  return /^(?:Step \d+ of \d+|Using Calculator|Typing in a new editor tab|Preparing a local draft|Moving through the browser|Checking the active window|Reading the screen and preparing a reply|Connecting to the desktop|Starting computer)$/.test(
    text,
  )
    ? text
    : "Using the computer";
}

export function presence({
  turn,
  team,
  status,
  failed,
  approval,
  group,
  online = true,
}: {
  // The open conversation streams its events.
  turn?: Turn;
  // The plan behind that turn. It can stall while the turn still coordinates.
  team?: Teamwork;
  // Every other bot only reports the status of its current run.
  status?: string;
  // Its latest reply ended this way and nobody has opened the chat since.
  failed?: string;
  // It wants to change something and waits for an OK.
  approval?: boolean;
  group?: boolean;
  online?: boolean;
}): Presence {
  const state = turn?.status ?? status ?? "";
  const computer = !!turn?.computer;
  const show = (signal: Signal, label: string) => ({
    signal,
    label,
    stale: !online,
  });
  if (approval) return show("review", "Needs your OK");
  switch (state) {
    case "review":
      return show("review", "Review needed");
    case "queued":
      return show("working", "Waiting to start");
    case "writing":
      return show("working", "Saving a file");
    case "coordinating":
    case "delegating":
      if (team?.state === "attention") return show("review", team.label);
      if (team?.state === "paused") return show("", team.label);
      return show(
        "working",
        quiet(turn?.detail ?? "") || "Working with others",
      );
    case "tool":
      return show(
        computer ? "computer" : "working",
        action(turn?.detail, computer),
      );
    case "working":
      return show("working", turn?.text ? "Writing a reply" : "Thinking");
    case "reviewing":
      return show("working", "Reviewing the call");
    case "approval":
    case "running":
      return show("working", "Working");
  }
  if (failed && Object.hasOwn(endings, failed))
    return show("review", endings[failed]);
  return group ? show("working", "Working in a group") : show("", "");
}

const asking = new Set(["Review needed", "Needs your OK"]);
// Read from the label, so the face never says something the words don't.
export function feeling({ signal, label }: Presence): Feeling | undefined {
  if (signal === "review" && !asking.has(label)) return "stuck";
  if (label === "Team paused") return "asleep";
  if (label === "Writing a reply") return "writing";
}

// Losing the connection says nothing about the work itself.
export function describe({ label, stale }: Presence) {
  return stale && label ? "Reconnecting · last seen " + lower(label) : label;
}
const lower = (s: string) => s[0].toLowerCase() + s.slice(1);

// Which bots have something new since the last look. The first look only
// remembers, so opening Posse never repeats old news.
export function fresh(
  before: Set<string> | undefined,
  { updated = [], approvals = {} }: News,
  streamed: string[],
  muted: string[],
) {
  const now = new Set([
    // Chats with an open stream announce their own replies.
    ...updated.filter((bot) => !streamed.includes(bot)),
    ...Object.keys(approvals).map((bot) => "ok-" + bot),
  ]);
  const news = !before
    ? []
    : [...now].filter(
        (tag) => !before.has(tag) && !muted.includes(tag.replace(/^ok-/, "")),
      );
  return { now, news };
}
export type News = { updated?: string[]; approvals?: Record<string, string> };
