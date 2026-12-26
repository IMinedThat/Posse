// One pure mapping from stored run events to what a person sees. The roster,
// title, inspector and thread all read from here, so they can't disagree.
import { endings, type Reason } from "../controller/endings.ts";
import { action, thinking, writing, type Step } from "../controller/steps.ts";
export { action };
export type Signal = "" | "review" | "working" | "computer";
export type Presence = {
  signal: Signal;
  label: string;
  stale: boolean;
  // Its last reply ended without an answer.
  failed?: true;
  // That was because Posse closed, and not because something went wrong.
  cut?: true;
  stopping?: true;
};
// What a bot's face shows beyond its mark.
export type Feeling =
  | "focused"
  | "pondering"
  | "searching"
  | "reading"
  | "coordinating"
  | "asleep"
  | "stuck"
  | "interrupted"
  | "writing"
  // During a voice call.
  | "listening"
  | "talking";
type Turn = {
  status: string;
  detail?: string;
  text?: string;
  computer?: string;
  steps?: Step[];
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

// How the last reply in a closed chat ended. Replies from before reasons were
// kept have none.
export type Ended = {
  status: string;
  reason?: string | null;
  run?: string;
  seq?: number | null;
  failure?: number | null;
  silent?: boolean;
};
const failed = (status = "") =>
  ["error", "interrupted", "expired"].includes(status);
export function ending({ status, reason }: Ended): {
  label: string;
  yours?: true;
} {
  if (status === "expired") return { label: "Review expired", yours: true };
  return Object.hasOwn(endings, reason ?? "")
    ? endings[reason as Reason]
    : endings[status === "interrupted" ? "restart" : "unknown"];
}
// Anything else that ended is a failure, a stop or unknown. None is a success.
export const finished = (status = "") =>
  ["done", "saved", "written"].includes(status);
const quiet = (value: string) => value.replace(/…$/, "").trim();

export function presence({
  turn,
  team,
  status,
  doing,
  ended,
  approval,
  group,
  online = true,
}: {
  // The open conversation streams its events.
  turn?: Turn;
  // The plan behind that turn. It can stall while the turn still coordinates.
  team?: Teamwork;
  // Every other bot only reports the status of its current run, and what kind
  // of step it is on. An older controller leaves that out.
  status?: string;
  doing?: string;
  // Its latest reply ended this way and nobody has opened the chat since.
  ended?: Ended;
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
  if (approval || turn?.steps?.some((step) => step.state === "asks"))
    return show("review", "Needs your OK");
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
      return show("working", turn?.text ? writing : thinking);
    case "reviewing":
      return show("working", "Reviewing the call");
    case "approval":
      return show("working", "Working");
    case "running":
      return show("working", doing || "Working");
  }
  if (ended && failed(ended.status)) {
    // An exclamation mark asks for something only the person can do.
    const { label, yours } = ending(ended);
    return {
      ...show(yours ? "review" : "", label),
      failed: true,
      ...(ended.status === "interrupted" && !yours && { cut: true }),
    };
  }
  if (ended?.failure && finished(ended.status))
    return { ...show("", "Earlier reply failed"), failed: true };
  if (ended?.status === "cancelled") return show("", "Stopped");
  if (ended?.status === "denied") return show("", "Declined");
  return group ? show("working", "Working in a group") : show("", "");
}

// Keep the mark, but don't act out work that is waiting or unconfirmed.
export const pauseMotion = (state: Presence) =>
  state.stale ||
  !!state.stopping ||
  state.signal === "review" ||
  state.label === "Waiting to start";

const asking = new Set(["Review needed", "Needs your OK"]);
// Read from the label, so the face never says something the words don't.
export function feeling({
  signal,
  label,
  failed,
  cut,
}: Presence): Feeling | undefined {
  if (cut) return "interrupted";
  if (failed || (signal === "review" && !asking.has(label))) return "stuck";
  if (label === "Team paused") return "asleep";
  if (signal !== "working" && signal !== "computer") return;
  if (label === thinking) return "pondering";
  if (label === writing || label === "Saving a file") return "writing";
  if (/^Working (?:with |in a group)/.test(label)) return "coordinating";
  if (/^(?:Reading |Looking back|Reviewing )/.test(label)) return "reading";
  if (
    signal === "computer" ||
    /^(?:Searching |Checking |Looking up )/.test(label)
  )
    return "searching";
}

// The open chat says in words how a reply ended, and its row says nothing. The
// face still tells a failure from an interruption. A stop was asked for, so it
// is neither and leaves no trace.
export const feelingAfter = (status = ""): Feeling | undefined =>
  status === "interrupted"
    ? "interrupted"
    : failed(status)
      ? "stuck"
      : undefined;

// Losing the connection says nothing about the work itself. What ended before
// that has still ended.
export function describe({ label, stale, failed }: Presence) {
  return stale && label && !failed
    ? "Reconnecting · last seen " + lower(label)
    : label;
}
const lower = (s: string) => s[0].toLowerCase() + s.slice(1);

// Which bots have something new since the last look, and which questions are no
// longer open. The first look only remembers, so opening Posse never repeats
// old news.
export function fresh(
  before: Set<string> | undefined,
  { ended = {}, approvals = {} }: News,
  streamed: string[],
  muted: string[],
) {
  const now = new Set<string>();
  for (const [bot, { status, failure, silent }] of Object.entries(ended)) {
    // The failure identity survives a later success within the same poll.
    // Record both, but let the failure take precedence in that poll.
    if (failure) now.add("bad-" + failure + ":" + bot);
    if (silent) continue;
    if (finished(status)) now.add(bot);
    else if (failure) continue;
    else if (failed(status)) now.add("bad-" + bot);
    // Somebody asked for a stop. What was unread before it is still old news.
    else
      for (const tag of [bot, "bad-" + bot]) if (before?.has(tag)) now.add(tag);
  }
  // A question comes last, so its notification is the one that stays.
  for (const bot of Object.keys(approvals)) now.add("ok-" + bot);
  const news = !before
    ? []
    : [...now].filter((tag) => {
        const { bot, event } = newsOf(tag);
        return (
          !before.has(tag) &&
          !(
            event === "done" &&
            ended[bot]?.failure &&
            !before.has("bad-" + ended[bot].failure + ":" + bot)
          ) &&
          !muted.includes(bot) &&
          // Chats with an open stream announce their own replies.
          (event === "approval" || !streamed.includes(bot))
        );
      });
  const closed = [...(before ?? [])]
    .filter((tag) => tag.startsWith("ok-") && !now.has(tag))
    .map((tag) => tag.slice(3));
  return { now, news, closed };
}
// Whom a piece of news is about, and what happened.
export const newsOf = (tag: string) => {
  const [, kind, bot] = /^(?:(ok-|bad-)(?:[0-9]+:)?)?(.*)$/s.exec(tag)!;
  return {
    bot,
    event: kind === "ok-" ? "approval" : kind ? "error" : "done",
  };
};
export type News = {
  ended?: Record<string, Ended>;
  approvals?: Record<string, string>;
};
