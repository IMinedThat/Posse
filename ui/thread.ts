import type { Spoken } from "./call-card.tsx";
import { stepped, type Step } from "../controller/steps.ts";

export type Identity = {
  name: string;
  avatar: number;
  role_label?: string;
  color?: string | null;
  instructions: string;
  auto_team?: boolean;
  auto_model?: boolean;
  economy?: boolean;
  revision: number;
};
export type Model = { id: string; label: string; installed: boolean };
export type Row = {
  created?: string;
  source?: string;
  seq: number;
  kind: string;
  run: string;
  value: string;
  options?: Model[];
  provider?: string;
};
export type Message = {
  created?: string;
  // What was chosen to answer it.
  source?: { auth: string; model: string };
  computer?: string;
  // What it did on that computer, one line each.
  did?: string[];
  // What it did for a reply, with how each step ended.
  steps?: Step[];
  // Written at the end by older replies, and by one request to one tool.
  receipt?: string;
  // What it kept or passed on, because the person asked for it.
  noted?: string[];
  usageAlert?: string;
  ticket?: number;
  id: string;
  prompt: string;
  text: string;
  status: string;
  detail: string;
  // Where it starts, where the answer starts and where it ended.
  from: number;
  answered?: number;
  ended?: number;
  // A finished voice call, kept as one line.
  call?: Spoken;
  // Asked for on a call, so the person never typed it.
  spoken?: boolean;
  // The first thing a new bot says, before anyone wrote to it.
  hello?: boolean;
  attached?: { id: string; name: string }[];
};
// Everything known about one chat, up to the event at `cursor`.
export type Thread = {
  cursor: number;
  messages: Message[];
  // How far this chat can be marked as read.
  settled: number;
  identity?: Identity;
  files?: { enabled: boolean; revision: number };
  profile?: {
    generation: number;
    engine: string;
    model?: string;
    provider?: string;
    auth?: string;
    remote?: string;
    options?: Model[];
  };
  // How long its model thinks. Empty is the model's own choice.
  thinking: { effort?: string | null; cyber?: string | null };
};
export const blank: Thread = {
  cursor: -1,
  messages: [],
  settled: 0,
  thinking: {},
};
// Events that leave a turn unfinished. Anything else is worth marking as read.
const progress = new Set([
  "user",
  "text",
  "call",
  "spoken",
  "attached",
  "reviewing",
  "tool",
  "computer",
  "step",
  "receipt",
  "noted",
  "delegating",
  "review",
  "fileReview",
  "approval",
  "writing",
]);
// Adds new events to a chat. A message nothing happened to stays the same
// object, so the window doesn't draw the whole history again for one word.
export function absorb(old: Thread, rows: Row[]): Thread {
  const next = { ...old };
  let latest = old.messages.at(-1);
  let turns: Map<string, Message> | undefined;
  let own = new Set<string>();
  for (const e of rows) {
    next.cursor = Math.max(next.cursor, e.seq);
    if (e.kind === "identity") {
      next.identity = { ...JSON.parse(e.value), revision: e.seq };
      continue;
    }
    if (e.kind === "engine") {
      const current = e.options ? JSON.parse(e.value) : { engine: e.value };
      next.profile = {
        generation: e.seq,
        engine: current.engine,
        auth: current.auth,
        remote: current.remote,
        model: current.model,
        options: e.options,
        provider: e.provider,
      };
      continue;
    }
    if (e.kind === "effort") {
      next.thinking = JSON.parse(e.value);
      continue;
    }
    if (e.kind === "permission") {
      next.files = { enabled: e.value === "true", revision: e.seq };
      continue;
    }
    if (e.kind === "reset") {
      turns = new Map();
      own = new Set();
      next.settled = 0;
      continue;
    }
    if (!progress.has(e.kind)) next.settled = Number(e.seq);
    // Streaming usually touches only the last turn. Index the current list
    // only when we need to insert a turn or look up an earlier one.
    if (!turns && (e.kind === "user" || e.run !== latest?.id)) {
      turns = new Map(old.messages.map((m) => [m.id, m]));
      if (latest) turns.set(latest.id, latest);
    }
    if (e.kind === "user" && turns) {
      own.add(e.run);
      turns.set(e.run, {
        id: e.run,
        created: e.created,
        source: e.source ? JSON.parse(e.source) : undefined,
        from: e.seq,
        prompt: e.value,
        text: "",
        status: "working",
        detail: "",
      });
    }
    let m = turns ? turns.get(e.run) : latest;
    if (!m) continue;
    if (!own.has(e.run)) {
      own.add(e.run);
      m = { ...m };
      if (turns) turns.set(e.run, m);
      else latest = m;
    }
    if (!progress.has(e.kind)) m.ended = e.seq;
    // What was done can arrive after its reply ended. It is read with the rest.
    else if (m.ended && ["step", "noted"].includes(e.kind))
      next.settled = e.seq;
    if (e.kind === "text") {
      m.answered ??= e.seq;
      m.text += e.value;
      // The step that gathered material is over once the reply begins.
      if (["tool", "delegating"].includes(m.status)) m.status = "working";
    } else if (e.kind === "computer") {
      m.computer = e.value;
      m.detail = "Connecting to the desktop…";
      m.status = "tool";
    } else if (e.kind === "call") {
      m.call = JSON.parse(e.value);
      m.status = "reviewing";
      m.detail ||= "Reviewing the call";
    } else if (e.kind === "spoken") {
      m.spoken = true;
      if (e.value === "hello") m.hello = true;
    } else if (e.kind === "attached") m.attached = JSON.parse(e.value);
    else if (e.kind === "step")
      m.steps = stepped(m.steps, e.value, {
        at: m.text.length,
        revision: e.seq,
      });
    else if (e.kind === "receipt") m.receipt = e.value;
    else if (e.kind === "noted") m.noted = [...(m.noted ?? []), e.value];
    else if (e.kind === "usageAlert") m.usageAlert = e.value;
    else if (e.kind !== "user") {
      if (e.kind === "fileReview") m.ticket = e.seq;
      if (e.kind === "tool" && m.computer)
        m.did = [...(m.did ?? []), e.value.replace(/…$/, "")];
      m.status = e.kind === "fileReview" ? "review" : e.kind;
      m.detail = e.value;
    }
  }
  if (turns) {
    if (own.size || turns.size !== old.messages.length)
      next.messages = [...turns.values()];
  } else if (latest && own.size) {
    next.messages = old.messages.slice();
    next.messages[next.messages.length - 1] = latest;
  }
  return next;
}

const open = new Set([
  "working",
  "delegating",
  "review",
  "tool",
  "approval",
  "writing",
]);
// Whether the chat is still waiting for this turn.
export const busy = (status: string) => open.has(status);
// Naming a call in the background needs no progress indicator.
export const preparingFollowUp = (turn?: Message) =>
  !!turn?.call?.followUp && turn.status === "reviewing";
// A remembered turn may have ended while its chat was closed. Until the chat
// has caught up, it only counts as work when the list of running replies names
// it too. Losing the connection later doesn't change what was already heard.
export const unconfirmed = (
  turn: Message | undefined,
  heard: boolean,
  running?: string,
) =>
  !!turn &&
  (busy(turn.status) || preparingFollowUp(turn)) &&
  !heard &&
  running !== turn.id;

// Keeps the last answer when a new one says the same, so asking again every few
// seconds only redraws the window when there is news.
export const unless =
  <T>(next: T) =>
  (old: T) =>
    JSON.stringify(old) === JSON.stringify(next) ? old : next;

// Chats opened lately, newest last. Coming back to one shows it at once and
// only asks for what happened since.
const kept = new Map<string, Thread>();
const most = 8;
export const recall = (chat: string) => kept.get(chat) ?? blank;
export function keep(chat: string, thread: Thread) {
  kept.delete(chat);
  if (thread.cursor < 0) return;
  kept.set(chat, thread);
  if (kept.size > most) kept.delete(kept.keys().next().value!);
}

// A question may have been delivered before the lock, and the stream
// carrying its dismissal can be delayed. Clear it from inactive chats too.
export function hideVaultRows(thread: Thread): Thread {
  let changed = false;
  const messages = thread.messages.map((m) => {
    if (!m.steps?.some((step) => step.service === "Vault" && step.asked))
      return m;
    changed = true;
    return {
      ...m,
      steps: m.steps.map((step) =>
        step.service === "Vault" ? { ...step, asked: undefined } : step,
      ),
    };
  });
  return changed ? { ...thread, messages } : thread;
}
export function hideCachedVaultRows() {
  for (const [chat, thread] of kept) kept.set(chat, hideVaultRows(thread));
}

// A long chat starts with its newest part. Earlier parts join it when the
// reader gets near the top, or at once when a link points there.
export const page = 60;
export function firstShown(
  messages: { id: string }[],
  head?: string,
  wanted?: string,
) {
  const at = head ? messages.findIndex((m) => m.id === head) : -1;
  const start = at < 0 ? Math.max(0, messages.length - page) : at;
  const target = wanted ? messages.findIndex((m) => m.id === wanted) : -1;
  return target >= 0 && target < start ? Math.max(0, target - 20) : start;
}
