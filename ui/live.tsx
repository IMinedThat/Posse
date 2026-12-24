import { SentFiles } from "./attachment.tsx";
import { included } from "../controller/providers.ts";
import { FileText, Clock3, Monitor } from "lucide-react";
import { ReplyBubble } from "./chat.tsx";
import { CallCard, type Spoken } from "./call-card.tsx";
import { outcome } from "../controller/cadence.ts";
import {
  describe,
  planFor,
  presence,
  type Presence,
  type Team,
} from "./presence.ts";
import { ScheduleNote, type ScheduleReceipt } from "./schedule-chat.tsx";
import { TeamNote, type TeamWork } from "./team.tsx";
import { publish } from "./notifications.tsx";
import {
  cloneElement,
  memo,
  useEffect,
  useImperativeHandle,
  useState,
  useRef,
  type ReactElement,
  type Ref,
  type RefObject,
} from "react";
import type { FaceProps } from "./avatar.tsx";
import { modelName } from "./bots.tsx";
import { ModelMark } from "./model-picker.tsx";
import {
  absorb,
  blank,
  firstShown,
  type Identity,
  keep,
  type Message,
  type Model,
  page,
  recall,
  type Row,
} from "./thread.ts";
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
  error: "Task failed",
  interrupted: "Task interrupted",
  written: "File saved",
  expired: "Review expired",
};
const busy = (status: string) =>
  ["working", "delegating", "review", "tool", "approval", "writing"].includes(
    status,
  );
export function useChat(conversation: string, muted = false, name = "") {
  const mutedRef = useRef(muted);
  const nameRef = useRef(name);
  nameRef.current = name;
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);
  const [thread, set] = useState(() => recall(conversation));
  const { identity, files, profile, thinking, messages } = thread;
  const [alert, notify] = useState("");
  const [refreshing, refresh] = useState(false);
  const [catalogMessage, setCatalogMessage] = useState("");
  const scope = "?conversation=" + conversation;
  const [online, connect] = useState(false),
    [error, fail] = useState(""),
    [sending, pending] = useState(false);
  const [previous, remember] = useState(conversation);
  if (previous !== conversation) {
    remember(conversation);
    set(recall(conversation));
    notify("");
    connect(false);
    fail("");
    pending(false);
    setCatalogMessage("");
  }
  useEffect(() => {
    if (conversation) keep(conversation, thread);
  }, [conversation, thread]);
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
    const calls = new Set<string>();
    async function stream() {
      while (!abort.signal.aborted) {
        const attempt = new AbortController();
        const cancel = () => attempt.abort();
        abort.signal.addEventListener("abort", cancel, { once: true });
        let timer = window.setTimeout(cancel, 20000);
        try {
          const res = await fetch("/events" + scope + "&after=" + cursor, {
            headers,
            signal: attempt.signal,
          });
          clearTimeout(timer);
          const heartbeat = res.headers.get("X-Posse-Heartbeat") === "1";
          if (
            res.status === 426 ||
            (res.ok &&
              res.headers.has("X-Posse-Protocol") &&
              res.headers.get("X-Posse-Protocol") !== "3")
          ) {
            connect(false);
            fail("Reopen Posse to update this window.");
            return;
          }
          if (res.status === 409 && cursor >= 0) {
            cursor = -1;
            synced = false;
            connect(false);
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
            if (heartbeat) timer = window.setTimeout(cancel, 15000);
            const { done, value } = await reader.read();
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
                if (synced && !mutedRef.current && news)
                  void publish(
                    row.run,
                    nameRef.current
                      ? {
                          bot: conversation,
                          name: nameRef.current,
                          event: row.kind,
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
            if (batch.length) set((old) => absorb(old, batch));
            if (synced) connect(true);
          }
        } catch {
          if (abort.signal.aborted) return;
        } finally {
          clearTimeout(timer);
          abort.signal.removeEventListener("abort", cancel);
          cancel();
        }
        synced = false;
        connect(false);
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
    void stream();
    return () => abort.abort();
  }, [conversation]);
  // A schedule can be confirmed while a reply is still going. The reply stays
  // current, in the same order the controller uses.
  const last = messages.findLast((m) => busy(m.status)) ?? messages.at(-1);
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
          fail(problem.error);
          return false;
        }
        fail(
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
      fail("Lost connection. Check the conversation before resending.");
      return false;
    } finally {
      pending(false);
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
      fail(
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
    error,
    sending,
    post,
    last,
    // How far this chat can be marked as read.
    settled: thread.settled,
    download,
    busy: last && busy(last.status),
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
  if (!stamp) return null;
  const date = new Date(stamp);
  const today = date.toDateString() === new Date().toDateString();
  return (
    <time dateTime={stamp} title={date.toLocaleString()}>
      {today
        ? (brief ? "" : "Today ") +
          date.toLocaleTimeString(undefined, {
            hour: "numeric",
            minute: "2-digit",
          })
        : date.toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
          })}
    </time>
  );
}
// One line that takes the place of the reply until there is one.
function Progress({
  turn,
  state,
  avatar,
  watch,
}: {
  turn: Message;
  state: Presence;
  avatar: ReactElement<FaceProps>;
  watch: () => void;
}) {
  if (!state.signal || state.signal === "review" || turn.call) return null;
  if (turn.status === "working" && turn.text && !state.stale) return null;
  return (
    <div className="progress">
      {cloneElement(avatar, {
        signal: "working",
        thinking: state.label === "Thinking" && !state.stale,
      })}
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
    </div>
  );
}
// Naming a call in the background needs no progress indicator.
export const preparingFollowUp = (turn?: Message) =>
  turn?.call?.followUp && turn.status === "reviewing";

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
          feeling: undefined,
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
  "quote" | "reuse" | "branch" | "routine" | "watch" | "library" | "schedule"
> & { pin: (id: string) => void; post: ReturnType<typeof useChat>["post"] };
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
  pinned,
  can,
  sending,
  newest,
  idle,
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
  pinned: boolean;
  // What the person may do with this message.
  can: string;
  sending: boolean;
  newest: boolean;
  idle: boolean;
  // Only while it is being worked on.
  state?: Presence;
  avatar?: ReactElement<FaceProps>;
  receipt?: ScheduleReceipt;
}) {
  return (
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
      {m.call ? (
        <CallCard bot={bot} name={name} call={m.call} />
      ) : m.spoken || !m.prompt ? null : (
        <p className="mine">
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
                {m.prompt.split("\n\n")[0].replace(/^> /gm, "")}
              </span>
              {m.prompt.slice(m.prompt.indexOf("\n\n") + 2)}
            </>
          ) : (
            m.prompt
          )}
        </p>
      )}
      {line === "reply" && <NewLine />}
      {team && work && <TeamNote key={team.id} {...{ team, work }} />}
      {m.text && (
        <ReplyBubble
          message={m.id}
          bot={bot}
          branch={
            can.includes("branch")
              ? () => act.current.branch?.(m.id, m.text)
              : undefined
          }
          pin={() => act.current.pin(m.id)}
          pinned={pinned}
          text={m.text}
          complete={m.status === "done"}
          quote={(text) => act.current.quote(text)}
        />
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
      {m.receipt && (
        <details className="tool-result">
          <summary>{m.computer ? "Computer activity" : "What it did"}</summary>
          <p>{m.receipt}</p>
        </details>
      )}
      {m.computer && idle && (
        <button
          className="save-reply"
          onClick={() => act.current.watch(m.computer === "shared")}
        >
          View computer
        </button>
      )}
      {avatar && m.call && <CallReview turn={m} avatar={avatar} />}
      {avatar && state && (
        <Progress
          turn={m}
          state={state}
          avatar={avatar}
          watch={() => act.current.watch(m.computer === "shared")}
        />
      )}
      {m.status === "schedule" && (
        <ScheduleNote
          // The note can arrive before the answer that allows Undo.
          key={String(!!receipt)}
          text={outcome(m.detail)}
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
      {["interrupted", "expired", "cancelled", "denied", "error"].includes(
        m.status,
      ) &&
        !(m.status === "cancelled" && team) && (
          <div className="outcome">
            <small>{m.detail}</small>
            {can.includes("reuse") &&
              newest &&
              (["interrupted", "expired", "error"].includes(m.status) ||
                // After you give the computer back, the bot can go on.
                (m.status === "cancelled" && m.computer)) && (
                <button onClick={() => act.current.reuse?.(m.prompt)}>
                  Edit and try again
                </button>
              )}
          </div>
        )}
    </div>
  );
});
export function Conversation({
  welcome,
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
  schedule,
  wanted,
  ref,
}: {
  welcome?: React.ReactNode;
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
  // The latest callbacks, kept out of what decides whether a message redraws.
  const act = useRef<Actions>(undefined!);
  act.current = {
    quote,
    reuse,
    branch,
    routine,
    watch,
    library,
    schedule,
    pin: (id) => void pins.toggle(id),
    post: chat.post,
  };
  const switched = switches(chat.messages);
  return (
    <>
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
          {/* First something that can answer, then its name. */}
          {chat.online && (chat.local || !chat.unavailable) && welcome}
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
            : presence({ turn: m, online: chat.online });
        const active =
          !!preparingFollowUp(m) ||
          (!!state.signal && state.signal !== "review");
        const team = planFor(teams, m.id);
        return (
          <Turn
            key={m.id}
            {...{ m, act, newest, team }}
            bot={chat.conversation}
            name={chat.name}
            state={active ? state : undefined}
            avatar={active ? avatar : undefined}
            work={team && work}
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
            idle={newest && !chat.busy}
            receipt={
              schedule.recent?.run === m.id ? schedule.recent : undefined
            }
          />
        );
      })}
      {chat.error && <small role="alert">{chat.error}</small>}
    </>
  );
}
