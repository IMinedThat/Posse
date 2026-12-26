import { lockPending } from "./vault-lock.ts";
import { Menu, messageContext, type Anchor } from "./bot-menu.tsx";
import { plain } from "./plain.ts";
import { SentFiles } from "./attachment.tsx";
import { included } from "../controller/providers.ts";
import {
  Copy,
  CornerUpLeft,
  Ellipsis,
  PenLine,
  FileText,
  Clock3,
  Monitor,
} from "lucide-react";
import { ReplyBubble } from "./chat.tsx";
import { CallCard, type Spoken } from "./call-card.tsx";
import { outcome } from "../controller/cadence.ts";
import {
  describe,
  feeling,
  finished,
  pauseMotion,
  planFor,
  presence,
  type Presence,
  type Team,
} from "./presence.ts";
import { ScheduleNote, type ScheduleReceipt } from "./schedule-chat.tsx";
import { AnswerInfo } from "./answer-info.tsx";
import { Steps } from "./steps.tsx";
import { ChangeCard } from "./change-card.tsx";
import { closing, parts } from "./changes.ts";
import { acknowledged } from "../controller/outcomes.ts";
import { standing, withPerson } from "../controller/steps.ts";
import { TeamNote, type TeamWork } from "./team.tsx";
import { PeopleProvider } from "./people.tsx";
import { Mentions, Written } from "./mentions.tsx";
import { HandoffLine, TeamChat } from "./team-chat.tsx";
import { useHandoffs, type Handoff } from "./handoffs.ts";
import { publish } from "./notifications.tsx";
import {
  cloneElement,
  memo,
  useEffect,
  useImperativeHandle,
  useState,
  useMemo,
  useRef,
  type ReactElement,
  type ReactNode,
  type Ref,
  type RefObject,
} from "react";
import type { FaceProps } from "./avatar.tsx";
import { modelName } from "./bots.tsx";
import { ModelMark } from "./model-picker.tsx";
import {
  absorb,
  blank,
  busy,
  firstShown,
  hideVaultRows,
  hideCachedVaultRows,
  type Identity,
  keep,
  type Message,
  type Model,
  page,
  preparingFollowUp,
  recall,
  type Row,
  unconfirmed,
} from "./thread.ts";
export { preparingFollowUp } from "./thread.ts";
export type { Identity } from "./thread.ts";
const controller = document.querySelector<HTMLMetaElement>(
  "meta[name=local-controller]",
);
export const live = !!controller;
// A running v1 launcher can serve the newly built UI until its next restart.
const legacy = controller?.content === "1";
if (live && location.hash) {
  sessionStorage.setItem("workspace", location.hash.slice(1));
  history.replaceState(null, "", "/");
}
const notices: Record<string, string> = {
  done: "Reply ready",
  review: "Review needed",
  fileReview: "Review needed",
  error: "Couldn’t finish",
  interrupted: "Task interrupted",
  written: "File saved",
  expired: "Review expired",
};
export function useChat(
  conversation: string,
  muted = false,
  name = "",
  // The reply this bot is working on, as the roster heard it.
  running?: string,
) {
  const mutedRef = useRef(muted);
  const nameRef = useRef(name);
  nameRef.current = name;
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);
  const [thread, set] = useState(() => recall(conversation));
  const { identity, files, profile, thinking, messages } = thread;
  const [alert, notify] = useState("");
  const [acknowledging, acknowledge] = useState<string>();
  const [stopId, stopping] = useState<string>();
  const activeStop = useRef<string>(undefined);
  const [refreshing, refresh] = useState(false);
  const [catalogMessage, setCatalogMessage] = useState("");
  const scope = "?conversation=" + conversation;
  const [online, connect] = useState(false),
    // Caught up at least once since this chat was opened.
    [heard, hear] = useState(false),
    // It was online before, or can't be reached. Opening a chat is neither.
    [lost, lose] = useState(false),
    [error, fail] = useState(""),
    [sending, pending] = useState(false);
  // An answer can come after its chat was left. What went wrong is said there,
  // once it is open again.
  const open = useRef(conversation);
  open.current = conversation;
  const missed = useRef(new Map<string, string>());
  const posting = useRef(0);
  function complain(text: string) {
    if (open.current === conversation) fail(text);
    else missed.current.set(conversation, text);
  }
  const [previous, remember] = useState(conversation);
  if (previous !== conversation) {
    remember(conversation);
    acknowledge(undefined);
    activeStop.current = undefined;
    stopping(undefined);
    set(recall(conversation));
    notify("");
    connect(false);
    hear(false);
    lose(false);
    fail(missed.current.get(conversation) ?? "");
    missed.current.delete(conversation);
    posting.current++;
    pending(false);
    setCatalogMessage("");
  }
  useEffect(() => {
    if (conversation)
      keep(conversation, lockPending() ? hideVaultRows(thread) : thread);
  }, [conversation, thread]);
  useEffect(() => {
    const hide = () => {
      hideCachedVaultRows();
      set(hideVaultRows);
    };
    window.addEventListener("posse-vault-locking", hide);
    window.addEventListener("posse-vault-locked", hide);
    return () => {
      window.removeEventListener("posse-vault-locking", hide);
      window.removeEventListener("posse-vault-locked", hide);
    };
  }, []);
  const headers = {
    "X-Posse-Protocol": "3",
    authorization:
      "Bearer " + (live ? sessionStorage.getItem("workspace") : ""),
  };
  useEffect(() => {
    if (!live || !conversation) return;
    const abort = new AbortController();
    let synced = false;
    let cursor = Math.max(legacy ? 0 : -1, recall(conversation).cursor);
    const calls = new Set(
      recall(conversation)
        .messages.filter((m) => m.call && !m.text)
        .map((m) => m.id),
    );
    let dip: number | undefined;
    // What came before now arrives in parts, and a part can end in the middle
    // of a reply. It is shown once all of it is here, never as work going on.
    let waiting: Row[] = [];
    // Nobody sees the chat while the window is hidden, but point and chat goes
    // on showing its replies. More words get there a few times a second.
    // Anything else, such as the end or a question, still comes at once.
    let later: number | undefined,
      shown = 0;
    function show() {
      clearTimeout(later);
      later = undefined;
      shown = performance.now();
      const rows = waiting;
      waiting = [];
      if (rows.length) {
        const pending = lockPending();
        set((old) => {
          const next = absorb(old, rows);
          return pending ? hideVaultRows(next) : next;
        });
      }
    }
    const overdue = () => {
      if (later !== undefined) show();
    };
    let connected = false;
    function arrived() {
      if (
        connected &&
        document.hidden &&
        waiting.length &&
        waiting.every((row) => row.kind === "text") &&
        performance.now() - shown < 200
      ) {
        later ??= window.setTimeout(show, 200);
        return;
      }
      show();
      connected = true;
      connect(true);
      hear(true);
      lose(false);
    }
    document.addEventListener("visibilitychange", overdue);
    function drop() {
      overdue();
      connected = false;
      connect(false);
      lose(true);
    }
    async function stream() {
      while (!abort.signal.aborted) {
        const attempt = new AbortController();
        const cancel = () => attempt.abort();
        abort.signal.addEventListener("abort", cancel, { once: true });
        let timer = window.setTimeout(cancel, 20000);
        let quiet: number | undefined = window.setTimeout(drop, 5000);
        try {
          const res = await fetch("/events" + scope + "&after=" + cursor, {
            headers,
            signal: attempt.signal,
          });
          clearTimeout(quiet);
          clearTimeout(timer);
          const heartbeat = res.headers.get("X-Posse-Heartbeat") === "1";
          if (
            res.status === 426 ||
            (res.ok &&
              res.headers.has("X-Posse-Protocol") &&
              res.headers.get("X-Posse-Protocol") !== "3")
          ) {
            drop();
            fail("Reopen Posse to update this window.");
            return;
          }
          if (res.status === 409 && cursor >= 0) {
            cursor = -1;
            synced = false;
            waiting = [];
            drop();
            set(blank);
            continue;
          }
          if (res.status === 401) {
            if (sessionStorage.webOwner) {
              sessionStorage.removeItem("webOwner");
              sessionStorage.removeItem("workspace");
              location.reload();
              return;
            }
            drop();
            fail("Open this workspace using its local launcher.");
            return;
          }
          if (!res.ok || !res.body) throw Error();
          const reader = res.body
            .pipeThrough(new TextDecoderStream())
            .getReader();
          let buffer = "";
          for (;;) {
            // Older controllers do not promise keepalives. Only time out advertised streams.
            if (heartbeat) {
              // Freeze the last observation before giving up on the stream.
              quiet = window.setTimeout(drop, 5000);
              timer = window.setTimeout(cancel, 15000);
            }
            const { done, value } = await reader.read();
            clearTimeout(quiet);
            clearTimeout(timer);
            if (abort.signal.aborted) return;
            if (done) break;
            buffer += value;
            const parts = buffer.split("\n\n");
            buffer = parts.pop()!;
            const batch: Row[] = [];
            for (const part of parts) {
              const data = part
                .split("\n")
                .find((line) => line.startsWith("data: "));
              if (!data) continue;
              const row = JSON.parse(data.slice(6));
              if (row.kind === "synced") {
                synced = true;
                continue;
              }
              row.seq = Number(row.seq);
              if (row.seq > cursor) {
                // A call reviewed without a message is no news.
                if (row.kind === "call") calls.add(row.run);
                if (row.kind === "text") calls.delete(row.run);
                const news =
                  notices[row.kind] &&
                  !(row.kind === "done" && calls.has(row.run));
                // Only a newly recorded request, never history or a reconnect.
                if (synced && row.kind === "user" && row.value) {
                  clearTimeout(dip);
                  acknowledge(row.run);
                  dip = window.setTimeout(() => acknowledge(undefined), 240);
                }
                if (synced && !mutedRef.current && news)
                  void publish(
                    row.run,
                    nameRef.current
                      ? {
                          bot: conversation,
                          name: nameRef.current,
                          event: row.kind,
                          seq: row.seq,
                        }
                      : undefined,
                  );
                if (
                  synced &&
                  (news ||
                    [
                      "user",
                      "reset",
                      "denied",
                      "cancelled",
                      "saved",
                      "schedule",
                    ].includes(row.kind))
                )
                  notify(mutedRef.current ? "" : (notices[row.kind] ?? ""));
                batch.push(row);
                cursor = row.seq;
              }
            }
            waiting.push(...batch);
            if (synced) arrived();
          }
        } catch {
          if (abort.signal.aborted) return;
        } finally {
          clearTimeout(timer);
          clearTimeout(quiet);
          abort.signal.removeEventListener("abort", cancel);
          cancel();
        }
        synced = false;
        drop();
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
    void stream();
    return () => {
      clearTimeout(dip);
      // The chat is asked for these again from the last event it showed.
      clearTimeout(later);
      document.removeEventListener("visibilitychange", overdue);
      abort.abort();
    };
  }, [conversation]);
  // A schedule can be confirmed while a reply is still going. The reply stays
  // current, in the same order the controller uses.
  const last = messages.findLast((m) => busy(m.status)) ?? messages.at(-1);
  const catchingUp = unconfirmed(last, heard, running);
  const going = !!last && busy(last.status) && !catchingUp;
  async function stop() {
    if (!last || !busy(last.status) || activeStop.current === last.id) return;
    const id = last.id;
    activeStop.current = id;
    stopping(id);
    fail("");
    try {
      const result = await fetch("/cancelled" + scope, {
        method: "POST",
        headers,
        body: JSON.stringify({ id, generation: profile?.generation }),
        signal: AbortSignal.timeout(10000),
      });
      if (!result.ok) throw Error();
      // Only the matching terminal event can confirm the stop.
    } catch {
      if (activeStop.current === id) {
        activeStop.current = undefined;
        stopping(undefined);
        fail("Couldn’t confirm stop. Check the current reply.");
      }
    }
  }
  useEffect(() => {
    if (stopId && (last?.id !== stopId || !busy(last.status))) {
      activeStop.current = undefined;
      stopping(undefined);
    }
  }, [last?.id, last?.status, stopId]);
  async function discover() {
    refresh(true);
    setCatalogMessage("");
    try {
      const result = await fetch("/models" + scope, { headers });
      if (!result.ok) throw Error();
      const options: Model[] = await result.json();
      set((old) =>
        old.profile ? { ...old, profile: { ...old.profile, options } } : old,
      );
      setCatalogMessage(
        options.filter((m) => m.installed).length + " installed",
      );
    } catch {
      setCatalogMessage("Couldn’t refresh models. Check the local connection.");
    } finally {
      refresh(false);
    }
  }
  async function post(
    action: string,
    id: string,
    text?: string,
    ticket?: number,
    edit?: Identity,
    consent = false,
    attachments?: string[],
    preferLocal = false,
  ) {
    const turn = ++posting.current;
    pending(true);
    fail("");
    try {
      const result = await fetch("/" + action + scope, {
        method: "POST",
        headers,
        body: JSON.stringify({
          id,
          consent,
          preferLocal,
          attachments,
          text,
          identityRevision: edit?.revision ?? identity?.revision,
          identity: edit,
          generation: profile?.generation,
          revision: files?.revision,
          enabled: action === "permission" ? !files?.enabled : undefined,
          source: action === "propose" ? text : undefined,
          ticket,
          ...(action === "model"
            ? { model: id, provider: profile?.provider ?? "mlx", auth: "none" }
            : {}),
        }),
      });
      if (!result.ok) {
        const problem = await result.json().catch(() => ({}));
        if (typeof problem?.error === "string" && action === "send") {
          complain(problem.error);
          return false;
        }
        complain(
          action === "identity" && result.status === 400
            ? "Check the name and instructions for unsupported characters."
            : action === "model" && result.status === 400
              ? "That model is unavailable. Refresh models in settings."
              : result.status === 422
                ? "Another bot already has that name."
                : action === "identity" && result.status === 409
                  ? "This bot changed or is busy. Reopen its settings."
                  : result.status === 403 && action === "send"
                    ? profile?.remote
                      ? "This bot’s key isn’t available. Add it in Settings, under Accounts."
                      : "Enable Save replies as files in Library before using /file."
                    : result.status === 409
                      ? action === "model"
                        ? "The last reply is still closing, or this bot changed. Try again in a moment."
                        : "This request is no longer available."
                      : "Check your message and try again.",
        );
        return false;
      }
      return true;
    } catch {
      complain("Lost connection. Check the conversation before resending.");
      return false;
    } finally {
      if (turn === posting.current) pending(false);
    }
  }
  async function download(file?: Message) {
    try {
      const response = await fetch(
        file ? "/file" + scope + "&id=" + file.id : "/export" + scope,
        { headers },
      );
      if (!response.ok) throw Error();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await response.blob());
      const slug = identity?.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      a.download = file
        ? file.detail
        : slug
          ? slug + ".json"
          : conversation === "main"
            ? "chief-of-staff.json"
            : "ai-scout.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch {
      complain(
        file
          ? "File missing or changed. Check your local Library."
          : "Export failed. Check your connection.",
      );
    }
  }
  return {
    conversation,
    name:
      identity?.name ??
      (conversation === "main"
        ? "Chief of Staff"
        : conversation === "scout"
          ? "AI Scout"
          : "Connecting…"),
    identity,
    alert,
    notify,
    discover,
    refreshing,
    catalogMessage,
    remote: profile?.remote,
    effort: thinking.effort ?? "",
    cyber: thinking.cyber ?? "",
    auth: profile?.auth,
    // An API key costs money for every message, so nothing runs on it by
    // itself. A plan and the model on this Mac cost nothing extra.
    billed: !included(profile?.auth),
    unavailable:
      !profile?.remote &&
      profile?.options &&
      !profile.options.some(
        (m) => (identity?.auto_model || m.id === profile.model) && m.installed,
      ),
    messages,
    files,
    // Whether this computer has a model of its own to offer.
    local: !!profile?.options?.some((m) => m.installed),
    provider: profile?.provider,
    model: profile?.model,
    options: profile?.options,
    engine:
      profile?.engine ??
      (legacy ? (conversation === "main" ? "codex" : "hermes") : undefined),
    legacy: legacy && !profile,
    generation: profile?.generation,
    online: online && (!!profile || legacy),
    lost,
    // Its last turn looks unfinished, and nobody has said yet whether it is.
    catchingUp,
    error,
    sending,
    stop,
    stopRequested: !!stopId && stopId === last?.id && busy(last.status),
    acknowledging: !!acknowledging && acknowledging === last?.id,
    post,
    last,
    // How far this chat can be marked as read.
    settled: thread.settled,
    download,
    busy: going,
  };
}
// The first thing that arrived while its chat wasn't being read.
export type Fresh = { run: string; whole: boolean };
export function freshFrom(messages: Message[], since: number) {
  const m = messages.find((m) => (m.ended ?? 0) > since);
  return m && { run: m.id, whole: m.from > since };
}
// A line where another model takes over, so it's clear who said what. The sizes
// of the model on this Mac are picked per message and count as one.
const sourceOf = (m: Message) =>
  !m.source || m.call || m.spoken
    ? undefined
    : m.source.auth === "none"
      ? "none"
      : m.source.model;
function switches(messages: Message[]) {
  const found = new Set<string>();
  let before: string | undefined;
  for (const m of messages) {
    const now = sourceOf(m);
    if (!now) continue;
    if (before && before !== now) found.add(m.id);
    before = now;
  }
  return found;
}
const NewLine = () => (
  <div className="new-line" role="separator" aria-label="New">
    New
  </div>
);
export function ChatTime({
  stamp,
  brief,
}: {
  stamp?: string;
  // Just the clock, where the day is obvious.
  brief?: boolean;
}) {
  const date = new Date(stamp ?? 0);
  const now = new Date();
  // Writing a date out is slow, and the list does it for every bot each time
  // the window is drawn. It only changes at midnight and in another time zone.
  const [full, short] = useMemo(() => {
    const today = date.toDateString() === now.toDateString();
    return [
      date.toLocaleString(),
      today
        ? (brief ? "" : "Today ") +
          date.toLocaleTimeString(undefined, {
            hour: "numeric",
            minute: "2-digit",
          })
        : date.toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
          }),
    ];
  }, [stamp, brief, now.toDateString(), date.getTimezoneOffset()]);
  if (!stamp) return null;
  return (
    <time dateTime={stamp} title={full}>
      {short}
    </time>
  );
}
// The activity label gives way to the reply. Keep the same little face
// beside the work until the last words arrive.
function Progress({
  turn,
  state,
  avatar,
  watch,
  children,
}: {
  turn: Message;
  state: Presence;
  avatar: ReactElement<FaceProps>;
  watch: () => void;
  children?: ReactNode;
}) {
  const active = !!state.signal && state.signal !== "review" && !turn.call;
  const paused = pauseMotion(state);
  // Turn is keyed by run. Opening a completed chat never replays a smile.
  const [watched, watchRun] = useState(false);
  const done = watched && !active && !paused && finished(turn.status);
  useEffect(() => {
    if (done) {
      const timeout = setTimeout(() => watchRun(false), 480);
      return () => clearTimeout(timeout);
    }
    watchRun(active && !paused);
  }, [active, paused, done]);
  if (!active && !done) return null;
  const streaming = turn.status === "working" && turn.text && !paused;
  const activity = feeling(state);
  // Keep the first glance in chat. Reading and handoffs get their own beat.
  const inline =
    activity === "reading" ||
    activity === "coordinating" ||
    activity === "writing"
      ? activity
      : "focused";
  const face = cloneElement(avatar, {
    signal: done ? "" : "working",
    run: turn.id,
    succeeded: done,
    inline: true,
    animated: !paused,
    acknowledging: avatar.props.acknowledging && !paused && !done,
    feeling: done ? undefined : inline,
    thinking: false,
  });
  return (
    <div
      className={streaming || done ? "reply-face" : "progress"}
      data-done={done || undefined}
      data-paused={paused || undefined}
    >
      {face}
      {!streaming && !done && (
        <>
          <span role="status" data-stale={state.stale || undefined}>
            {describe(state)}
          </span>
          {turn.created && (
            <small className="since">
              since{" "}
              {new Date(turn.created).toLocaleTimeString(undefined, {
                hour: "numeric",
                minute: "2-digit",
              })}
            </small>
          )}
          {state.signal === "computer" && (
            <button onClick={watch}>
              <Monitor />
              Watch live
            </button>
          )}
        </>
      )}
      {children}
    </div>
  );
}
function CallReview({
  turn,
  avatar,
}: {
  turn: Message;
  avatar: ReactElement<FaceProps>;
}) {
  if (!preparingFollowUp(turn)) return null;
  return (
    <div className="call-review">
      <div className="progress">
        {cloneElement(avatar, {
          signal: "working",
          inline: true,
          feeling: "focused",
          thinking: false,
          succeeded: false,
          unread: false,
        })}
        <span key={turn.detail} role="status">
          {turn.detail}
        </span>
      </div>
    </div>
  );
}
type Actions = Pick<
  Parameters<typeof Conversation>[0],
  | "quote"
  | "reuse"
  | "branch"
  | "routine"
  | "watch"
  | "library"
  | "schedule"
  | "connect"
  | "rules"
> & {
  pin: (id: string) => void;
  post: ReturnType<typeof useChat>["post"];
  handoff: (h: Handoff, source: HTMLElement) => void;
};
// One exchange. It redraws only when something about it changes, so typing and
// a reply streaming in below leave the rest of a long chat alone.
const Turn = memo(function Turn({
  m,
  act,
  bot,
  name,
  time,
  switched,
  line,
  team,
  work,
  handoffs,
  pinned,
  can,
  sending,
  newest,
  idle,
  online,
  state,
  avatar,
  receipt,
}: {
  m: Message;
  act: RefObject<Actions>;
  bot: string;
  name: string;
  time: boolean;
  switched: boolean;
  line?: "whole" | "reply";
  team?: Team;
  work?: TeamWork;
  // Messages it led to between this bot and others.
  handoffs?: Handoff[];
  pinned: boolean;
  // What the person may do with this message.
  can: string;
  sending: boolean;
  newest: boolean;
  idle: boolean;
  online: boolean;
  // Only while it is being worked on.
  state?: Presence;
  avatar?: ReactElement<FaceProps>;
  receipt?: ScheduleReceipt;
}) {
  const [promptMenu, openPrompt] = useState<Anchor>();
  const [copied, report] = useState("");
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => report(""), 2200);
    return () => clearTimeout(timer);
  }, [copied]);
  const over = !busy(m.status);
  // A team says for itself that it was stopped.
  const last =
    over &&
    closing(
      m.steps,
      m.status,
      m.status === "cancelled" && team ? "" : m.detail,
    );
  // What it did stays out of the way until someone looks for it. While it uses
  // a computer, a line can name what it types, so those wait for the end.
  const did = m.receipt ?? (over ? m.did?.join("\n") : undefined);
  const details = (m.steps || did) && (
    <button className="more" popoverTarget={"answer-" + m.id}>
      Details
    </button>
  );
  const content = parts(m, over);
  const ending = content.findLast((part) => "text" in part);
  // What the person did with it since, below everything the bot had said.
  const became = over && acknowledged(m.steps);
  // A change that waits for a yes, or is going out after one, says so itself.
  const asked = m.steps?.some(
    (s) => s.ask && !withPerson(s) && standing(s, over) === "now",
  );
  const turn = (
    <div id={"turn-" + m.id} tabIndex={-1} className="turn">
      {line === "whole" && <NewLine />}
      {time && <ChatTime stamp={m.created} />}
      {switched && (
        <div className="switched">
          <ModelMark brand={m.source!.auth} />
          Now on{" "}
          {m.source!.auth === "none" ? "Local AI" : modelName(m.source!.model)}
        </div>
      )}
      {promptMenu && (
        <Menu
          root="Message actions"
          anchor={promptMenu}
          close={() => openPrompt(undefined)}
          pages={{
            "Message actions": [
              ["Copy message", Copy],
              ["Quote message", CornerUpLeft],
              ...(can.includes("reuse")
                ? [["Add to draft", PenLine] as const]
                : []),
            ],
          }}
          action={async (action) => {
            if (action === "Quote message") act.current.quote(m.prompt);
            if (action === "Add to draft") act.current.reuse?.(m.prompt);
            if (action === "Copy message") {
              try {
                await navigator.clipboard.writeText(m.prompt);
                report("Copied");
              } catch {
                report("Select text to copy");
              }
            }
          }}
        />
      )}
      {m.call ? (
        <CallCard bot={bot} name={name} call={m.call} />
      ) : m.spoken || !m.prompt ? null : (
        <p className="mine" {...messageContext(openPrompt, ".prompt-more")}>
          <button
            type="button"
            className="prompt-more"
            aria-label="Message actions"
            title="Message actions"
            aria-haspopup="menu"
            aria-expanded={!!promptMenu}
            onClick={(e) => {
              const source = e.currentTarget;
              const rect = source.getBoundingClientRect();
              openPrompt({
                key: "prompt",
                source,
                x: rect.left,
                y: rect.bottom,
                above: rect.top,
              });
            }}
          >
            <Ellipsis size={15} />
          </button>
          {m.attached && <SentFiles bot={bot} files={m.attached} />}
          {can.includes("schedule") &&
            m.status === "done" &&
            !m.prompt.trim().startsWith("/") && (
              <button
                className="repeat-prompt"
                aria-label="Schedule this message"
                title="Schedule this message"
                onClick={() => act.current.routine?.(m.prompt)}
              >
                <Clock3 />
              </button>
            )}
          {/^\/(save|file) /.test(m.prompt) ? (
            <>
              <span
                className="command-type"
                title={
                  m.prompt.startsWith("/save ") ? "Library note" : "Text file"
                }
              >
                <FileText />
                <span>{m.prompt.slice(0, 6)}</span>
              </span>
              {m.prompt.slice(6)}
            </>
          ) : m.prompt.startsWith("> ") && m.prompt.includes("\n\n") ? (
            <>
              <span className="sent-quote">
                {m.prompt
                  .split("\n\n")[0]
                  .replace(/^> /gm, "")
                  .split("\n—\n")
                  .map((part) => plain(part, Infinity))
                  .join("\n—\n")}
              </span>
              <Mentions text={m.prompt.slice(m.prompt.indexOf("\n\n") + 2)} />
            </>
          ) : (
            <Mentions text={m.prompt} />
          )}
        </p>
      )}
      {copied && <small role="status">{copied}</small>}
      {line === "reply" && <NewLine />}
      {handoffs?.map((h) => (
        <HandoffLine
          key={h.id}
          handoff={h}
          open={(h, source) => act.current.handoff(h, source)}
        />
      ))}
      {team && work && (
        <TeamNote
          key={team.id}
          {...{ team, work }}
          covered={
            team.steps.length === 2 &&
            !!handoffs?.some(
              (h) =>
                h.target === team.steps[0].bot &&
                (h.status === "replied" || h.status === "working"),
            )
          }
        />
      )}
      {content.map((part, i) =>
        "steps" in part ? (
          <ChangeCard
            // It stays the same one while it folds.
            key={"change-" + part.steps.at(-1)!.n}
            {...{ bot, over, online }}
            steps={part.steps}
            setUp={(app) => act.current.connect(app)}
            manageRules={(email, people) => act.current.rules(email, people)}
          />
        ) : (
          <ReplyBubble
            key={i}
            bot={bot}
            // What belongs to the whole reply is offered once, at its end.
            {...(part === ending && {
              message: m.id,
              branch: can.includes("branch")
                ? () => act.current.branch?.(m.id, m.text)
                : undefined,
              pin: () => act.current.pin(m.id),
              pinned,
            })}
            text={part.text}
            complete={m.status === "done"}
            quote={(text) => act.current.quote(text)}
          />
        ),
      )}
      {became && (
        <div className="response acknowledged">
          <p className="reply" role="status">
            {became}
          </p>
        </div>
      )}
      {can.includes("save") && m.status === "done" && m.text && (
        <button
          className="save-reply"
          disabled={sending || can.includes("wait")}
          onClick={() => act.current.post("propose", crypto.randomUUID(), m.id)}
        >
          Save as text file
        </button>
      )}
      {m.usageAlert && <small role="status">{m.usageAlert}</small>}
      {m.noted?.map((line) => (
        <small className="noted" key={line}>
          {line}
        </small>
      ))}
      {m.computer && idle && (
        <button
          className="save-reply"
          onClick={() => act.current.watch(m.computer === "shared")}
        >
          View computer
        </button>
      )}
      {avatar && m.call && <CallReview turn={m} avatar={avatar} />}
      {avatar && state && !asked && (
        <Progress
          turn={m}
          state={state}
          avatar={avatar}
          watch={() => act.current.watch(m.computer === "shared")}
        >
          {details}
        </Progress>
      )}
      {m.status === "schedule" && (
        <ScheduleNote
          // The note can arrive before the answer that allows Undo.
          key={String(!!receipt)}
          text={outcome(m.detail)}
          detail={m.detail}
          conversation={bot}
          receipt={receipt}
          view={() => act.current.schedule.view()}
          undone={() => act.current.schedule.undone()}
        />
      )}
      {["written", "saved"].includes(m.status) && (
        <div className="outcome">
          <small>
            {m.status === "written"
              ? m.detail + " saved to Library"
              : "Saved to Library"}
          </small>
          <button onClick={() => act.current.library()}>Open Library</button>
        </div>
      )}
      {m.status === "review" && (
        <div className="bubble" role="group" aria-label="Review needed">
          <b>
            {m.ticket
              ? "Create Reply-" + m.ticket + ".txt in " + name + "’s Library?"
              : "Save to " + name + "’s Library?"}
          </b>
          {m.ticket && (
            <small>
              Local text file · One-time approval · Expires in 5 minutes
            </small>
          )}
          <div className="reply">{m.detail}</div>
          <div className="actions">
            <button
              disabled={sending}
              className="white"
              onClick={() =>
                m.ticket
                  ? act.current.post("write", m.id, undefined, m.ticket)
                  : act.current.post("saved", m.id)
              }
            >
              Allow once
            </button>
            <button
              disabled={sending}
              onClick={() => act.current.post("denied", m.id)}
            >
              Deny
            </button>
          </div>
        </div>
      )}
      {last && last.text && (
        <div className="outcome">
          <small>{last.text}</small>
          {can.includes("reuse") &&
            newest &&
            last.again &&
            (["interrupted", "expired", "error"].includes(m.status) ||
              // After you give the computer back, the bot can go on.
              (m.status === "cancelled" && m.computer)) && (
              <button onClick={() => act.current.reuse?.(m.prompt)}>
                Edit and try again
              </button>
            )}
          {details}
        </div>
      )}
      {(details || (m.text && m.status === "done")) && (
        <AnswerInfo id={m.id} bot={bot}>
          {details && <b>Steps</b>}
          {m.steps && <Steps steps={m.steps} over={over} />}
          {did && <p className="steps">{did}</p>}
        </AnswerInfo>
      )}
    </div>
  );
  return <Written.Provider value={m.created}>{turn}</Written.Provider>;
});
export function Conversation({
  fresh,
  reuse,
  branch,
  pins,
  routine,
  quote,
  avatar,
  setup,
  chat,
  watch,
  presence: current,
  teams,
  work,
  library,
  connect,
  rules,
  schedule,
  wanted,
  ref,
}: {
  fresh?: Fresh;
  reuse?: (prompt: string) => void;
  branch?: (id: string, text: string) => void;
  pins: ReturnType<typeof import("./tasks.tsx").usePins>;
  quote: (s: string) => void;
  routine?: (prompt?: string) => void;
  avatar: ReactElement<FaceProps>;
  setup: () => void;
  chat: ReturnType<typeof useChat>;
  watch: (shared: boolean) => void;
  // The same reading the roster and title use.
  presence?: Presence;
  teams: Team[];
  work: TeamWork;
  library: () => void;
  // Goes to one app in Marketplace.
  connect: (app: string) => void;
  // Goes to the rules for an email on a card, in Settings.
  rules: (email: string, people: string[]) => void;
  // The change made in this window, which is the only one it can still undo.
  schedule: { recent?: ScheduleReceipt; view: () => void; undone: () => void };
  // A message someone is on their way to, which may be further back.
  wanted?: string;
  // Asks for older messages when the reader nears the top.
  ref?: Ref<{ earlier: () => void }>;
}) {
  // Once the chat has arrived, its first message stays put as new ones come.
  const [head, hold] = useState<string>();
  const start = firstShown(chat.messages, head, wanted);
  const first = chat.messages[start]?.id;
  useEffect(() => {
    if (chat.online && first !== head) hold(first);
  }, [chat.online, first, head]);
  function earlier() {
    if (start) hold(chat.messages[Math.max(0, start - page)].id);
  }
  useImperativeHandle(ref, () => ({ earlier }));
  // The bots this one wrote to, for the messages that are shown.
  const [reading, read] = useState<{
    handoff: Handoff;
    host: HTMLElement;
    opener: HTMLElement;
  }>();
  const handoffs = useHandoffs(
    chat.conversation,
    chat.messages.slice(start).map((m) => ({
      id: m.id,
      mark: [
        m.status,
        m.steps?.map((s) => s.n + s.state),
        planFor(teams, m.id)?.steps.map((s) => s.status),
      ].join(),
    })),
    chat.online,
    reading?.handoff.id,
  );
  const opened =
    reading &&
    (handoffs
      .of(reading.handoff.run)
      ?.find((h) => h.id === reading.handoff.id) ??
      reading.handoff);
  // Something outside that conversation, such as a search result or a pinned
  // reply, can lead to a message below it. The chat is what counts then.
  const elsewhere = useRef(false);
  useEffect(() => {
    if (!reading) return;
    elsewhere.current = false;
    const outside = (e: Event) => {
      elsewhere.current = !(e.target as Element).closest?.(
        ".team-chat, .bot-profile",
      );
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", outside, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", outside, true);
    };
  }, [reading]);
  useEffect(() => {
    if (wanted && elsewhere.current) read(undefined);
  }, [wanted]);
  // The latest callbacks, kept out of what decides whether a message redraws.
  const act = useRef<Actions>(undefined!);
  act.current = {
    quote,
    reuse,
    branch,
    routine,
    watch,
    library,
    connect,
    rules,
    schedule,
    pin: (id) => void pins.toggle(id),
    post: chat.post,
    handoff(handoff, opener) {
      const host = opener.closest<HTMLElement>(".direct");
      if (host) read({ handoff, host, opener });
    },
  };
  const switched = switches(chat.messages);
  return (
    <PeopleProvider here={chat.conversation} work={work}>
      {!chat.messages.length && (
        <div className="welcome" data-connecting={!chat.online || undefined}>
          <div className="greeting">
            {avatar}
            <strong>{chat.name}</strong>
          </div>
          {chat.online &&
            (chat.unavailable ? (
              chat.local ? (
                <button className="connection-link" onClick={setup}>
                  Choose a model
                </button>
              ) : (
                <div className="connect-first">
                  <button type="button" className="white" onClick={setup}>
                    <ModelMark brand="chatgpt" />
                    <ModelMark brand="claude" />
                    Connect ChatGPT or Claude
                  </button>
                  <small>
                    Your bots answer with the plan you already have.
                  </small>
                </div>
              )
            ) : (
              chat.remote && (
                <small>Answers come from {modelName(chat.remote)}.</small>
              )
            ))}
        </div>
      )}
      {start > 0 && (
        <button type="button" className="earlier" onClick={earlier}>
          Show earlier messages
        </button>
      )}
      {chat.messages.slice(start).map((m, n) => {
        const before = chat.messages[start + n - 1];
        const newest = m === chat.last;
        const state =
          newest && current
            ? current
            : presence({ turn: m, online: !chat.lost });
        const active =
          !chat.catchingUp &&
          (preparingFollowUp(m) ||
            (!!state.signal && state.signal !== "review"));
        const showFace = active || (newest && !m.call && finished(m.status));
        const team = planFor(teams, m.id);
        return (
          <Turn
            key={m.id}
            {...{ m, act, newest, team }}
            bot={chat.conversation}
            name={chat.name}
            state={showFace ? state : undefined}
            avatar={showFace ? avatar : undefined}
            work={team && work}
            handoffs={handoffs.of(m.id)}
            time={
              !!m.created &&
              (!before ||
                Date.parse(m.created) - Date.parse(before.created ?? "") >=
                  15 * 60_000)
            }
            switched={switched.has(m.id)}
            line={
              fresh?.run === m.id
                ? fresh.whole
                  ? "whole"
                  : "reply"
                : undefined
            }
            pinned={pins.ids.has(m.id)}
            can={
              // A hello is only something to read and answer.
              m.hello
                ? ""
                : (branch ? "branch " : "") +
                  (routine ? "schedule " : "") +
                  (reuse ? "reuse " : "") +
                  (chat.files?.enabled ? "save " : "") +
                  (chat.files?.enabled && (!chat.online || chat.busy)
                    ? "wait "
                    : "")
            }
            sending={
              chat.sending && (m.status === "review" || !!chat.files?.enabled)
            }
            online={chat.online && !(newest && chat.stopRequested)}
            idle={newest && !chat.busy}
            receipt={
              schedule.recent?.run === m.id ? schedule.recent : undefined
            }
          />
        );
      })}
      {chat.error && <small role="alert">{chat.error}</small>}
      {reading && opened && (
        <TeamChat
          key={opened.id}
          handoff={opened}
          host={reading.host}
          opener={reading.opener}
          heard={handoffs.heard}
          close={() => read(undefined)}
        />
      )}
    </PeopleProvider>
  );
}
