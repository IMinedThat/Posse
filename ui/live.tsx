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
  useEffect,
  useState,
  useRef,
  type ReactElement,
} from "react";
import type { FaceProps } from "./avatar.tsx";
import { modelName } from "./bots.tsx";
import { ModelMark } from "./model-picker.tsx";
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
const notices: Record<string, string> = {
  done: "Reply ready",
  review: "Review needed",
  fileReview: "Review needed",
  error: "Task failed",
  interrupted: "Task interrupted",
  written: "File saved",
  expired: "Review expired",
};
type Model = { id: string; label: string; installed: boolean };
type Row = {
  created?: string;
  source?: string;
  seq: number;
  kind: string;
  run: string;
  value: string;
};
type Message = {
  created?: string;
  // What was chosen to answer it.
  source?: { auth: string; model: string };
  computer?: string;
  receipt?: string;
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
  attached?: { id: string; name: string }[];
};
const busy = (status: string) =>
  ["working", "delegating", "review", "tool", "approval", "writing"].includes(
    status,
  );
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
  "receipt",
  "delegating",
  "review",
  "fileReview",
  "approval",
  "writing",
]);
function reduce(rows: Row[]) {
  const turns = new Map<string, Message>();
  for (const e of rows) {
    if (e.kind === "user")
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
    const m = turns.get(e.run);
    if (!m) continue;
    if (!progress.has(e.kind)) m.ended = e.seq;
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
      m.detail ||= "Listening back";
    } else if (e.kind === "spoken") m.spoken = true;
    else if (e.kind === "attached") m.attached = JSON.parse(e.value);
    else if (e.kind === "receipt") m.receipt = e.value;
    else if (e.kind === "usageAlert") m.usageAlert = e.value;
    else if (e.kind !== "user") {
      if (e.kind === "fileReview") m.ticket = e.seq;
      m.status = e.kind === "fileReview" ? "review" : e.kind;
      m.detail = e.value;
    }
  }
  return [...turns.values()];
}
export function useChat(conversation: string, muted = false) {
  const mutedRef = useRef(muted);
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);
  const [identity, identify] = useState<Identity>();
  const [alert, notify] = useState("");
  const [refreshing, refresh] = useState(false);
  const [catalogMessage, setCatalogMessage] = useState("");
  const scope = "?conversation=" + conversation;
  const [files, grant] = useState<{ enabled: boolean; revision: number }>();
  const [profile, bind] = useState<{
    generation: number;
    engine: string;
    model?: string;
    provider?: string;
    auth?: string;
    remote?: string;
    options?: Model[];
  }>();
  // How long its model thinks. Empty is the model's own choice.
  const [thinking, think] = useState<{
    effort?: string | null;
    cyber?: string | null;
  }>({});
  const [rows, set] = useState<Row[]>([]),
    [online, connect] = useState(false),
    [error, fail] = useState(""),
    [sending, pending] = useState(false);
  const [previous, remember] = useState(conversation);
  if (previous !== conversation) {
    remember(conversation);
    set([]);
    identify(undefined);
    bind(undefined);
    grant(undefined);
    think({});
    notify("");
    connect(false);
    fail("");
    pending(false);
    setCatalogMessage("");
  }
  const headers = {
    "X-Posse-Protocol": "3",
    authorization:
      "Bearer " + (live ? sessionStorage.getItem("workspace") : ""),
  };
  useEffect(() => {
    if (!live || !conversation) return;
    const abort = new AbortController();
    let synced = false;
    let cursor = legacy ? 0 : -1;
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
            set([]);
            identify(undefined);
            bind(undefined);
            grant(undefined);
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
              if (row.seq > cursor) {
                // A call reviewed without a message is no news.
                if (row.kind === "call") calls.add(row.run);
                if (row.kind === "text") calls.delete(row.run);
                const news =
                  notices[row.kind] &&
                  !(row.kind === "done" && calls.has(row.run));
                if (synced && !mutedRef.current && news) void publish(row.run);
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
                if (row.kind === "identity")
                  identify({ ...JSON.parse(row.value), revision: row.seq });
                else if (row.kind === "engine") {
                  const current = row.options
                    ? JSON.parse(row.value)
                    : { engine: row.value };
                  bind({
                    generation: row.seq,
                    engine: current.engine,
                    auth: current.auth,
                    remote: current.remote,
                    model: current.model,
                    options: row.options,
                    provider: row.provider,
                  });
                } else if (row.kind === "effort") think(JSON.parse(row.value));
                else if (row.kind === "permission")
                  grant({ enabled: row.value === "true", revision: row.seq });
                else batch.push(row);
                cursor = row.seq;
              }
            }
            if (batch.length)
              set((old) => {
                const reset = batch.findLastIndex((e) => e.kind === "reset");
                return reset < 0 ? [...old, ...batch] : batch.slice(reset + 1);
              });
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
  const messages = reduce(rows);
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
      bind((old) => old && { ...old, options });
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
    settled: Number(rows.findLast((r) => !progress.has(r.kind))?.seq ?? 0),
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
// After a call the bot looks up, goes back over it, and either writes or shows
// that it has nothing to add before it leaves.
function CallReview({
  turn,
  avatar,
}: {
  turn: Message;
  avatar: ReactElement<FaceProps>;
}) {
  const reviewing = turn.status === "reviewing";
  const [step, show] = useState(reviewing ? "busy" : "gone");
  const [was, note] = useState(reviewing);
  if (was !== reviewing) {
    note(reviewing);
    show(reviewing ? "busy" : turn.text ? "gone" : "settled");
  }
  useEffect(() => {
    if (step !== "settled" && step !== "leaving") return;
    const timer = setTimeout(
      () => show(step === "settled" ? "leaving" : "gone"),
      step === "settled" ? 2000 : 320,
    );
    return () => clearTimeout(timer);
  }, [step]);
  if (step === "gone") return null;
  const label = step === "busy" ? turn.detail : "Nothing left to do";
  return (
    <div className="call-review" data-step={step}>
      <div className="progress">
        {cloneElement(avatar, {
          signal: step === "busy" ? "working" : "",
          feeling: undefined,
          thinking: false,
          succeeded: true,
          unread: false,
        })}
        <span key={label} role="status">
          {label}
        </span>
      </div>
    </div>
  );
}
function Teammates({
  turn,
  teams,
  work,
}: {
  turn: string;
  teams: Team[];
  work: TeamWork;
}) {
  const team = planFor(teams, turn);
  return team ? <TeamNote key={team.id} {...{ team, work }} /> : null;
}
export function Conversation({
  welcome,
  hello,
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
}: {
  welcome?: React.ReactNode;
  // Just created, so the bot opens the conversation.
  hello?: boolean;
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
}) {
  const switched = switches(chat.messages);
  return (
    <>
      {!chat.messages.length && (
        <div className="welcome" data-connecting={!chat.online || undefined}>
          <div className="greeting">
            {avatar}
            <strong>{chat.name}</strong>
          </div>
          {hello && (
            <p className="hello">
              Hi, I’m {chat.name}. What would you like help with?
            </p>
          )}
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
      {chat.messages.map((m, index) => (
        <div key={m.id} id={"turn-" + m.id} tabIndex={-1} className="turn">
          {fresh?.run === m.id && fresh.whole && <NewLine />}
          {m.created &&
            (!index ||
              Date.parse(m.created) -
                Date.parse(chat.messages[index - 1].created ?? "") >=
                15 * 60_000) && <ChatTime stamp={m.created} />}
          {switched.has(m.id) && (
            <div className="switched">
              <ModelMark brand={m.source!.auth} />
              Now on{" "}
              {m.source!.auth === "none"
                ? "Local AI"
                : modelName(m.source!.model)}
            </div>
          )}
          {m.call ? (
            <CallCard bot={chat.conversation} name={chat.name} call={m.call} />
          ) : m.spoken ? null : (
            <p className="mine">
              {m.attached && (
                <SentFiles bot={chat.conversation} files={m.attached} />
              )}
              {routine &&
                m.status === "done" &&
                !m.prompt.trim().startsWith("/") && (
                  <button
                    className="repeat-prompt"
                    aria-label="Schedule this message"
                    title="Schedule this message"
                    onClick={() => routine(m.prompt)}
                  >
                    <Clock3 />
                  </button>
                )}
              {/^\/(save|file) /.test(m.prompt) ? (
                <>
                  <span
                    className="command-type"
                    title={
                      m.prompt.startsWith("/save ")
                        ? "Library note"
                        : "Text file"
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
          {fresh?.run === m.id && !fresh.whole && <NewLine />}
          <Teammates turn={m.id} {...{ teams, work }} />
          {m.text && (
            <ReplyBubble
              message={m.id}
              bot={chat.conversation}
              branch={branch ? () => branch(m.id, m.text) : undefined}
              pin={() => void pins.toggle(m.id)}
              pinned={pins.ids.has(m.id)}
              text={m.text}
              complete={m.status === "done"}
              quote={quote}
            />
          )}
          {chat.files?.enabled && m.status === "done" && m.text && (
            <button
              className="save-reply"
              disabled={!chat.online || chat.sending || !!chat.busy}
              onClick={() => chat.post("propose", crypto.randomUUID(), m.id)}
            >
              Save as text file
            </button>
          )}
          {m.usageAlert && <small role="status">{m.usageAlert}</small>}
          {m.receipt && (
            <details className="tool-result">
              <summary>
                {m.computer ? "Computer activity" : "What it looked up"}
              </summary>
              <p>{m.receipt}</p>
            </details>
          )}
          {m.computer && m === chat.last && !chat.busy && (
            <button
              className="save-reply"
              onClick={() => watch(m.computer === "shared")}
            >
              View computer
            </button>
          )}
          {m.call && <CallReview turn={m} avatar={avatar} />}
          <Progress
            turn={m}
            state={
              m === chat.last && current
                ? current
                : presence({ turn: m, online: chat.online })
            }
            avatar={avatar}
            watch={() => watch(m.computer === "shared")}
          />
          {m.status === "schedule" && (
            <ScheduleNote
              // The note can arrive before the answer that allows Undo.
              key={String(schedule.recent?.run === m.id)}
              text={outcome(m.detail)}
              receipt={
                schedule.recent?.run === m.id ? schedule.recent : undefined
              }
              view={schedule.view}
              undone={schedule.undone}
            />
          )}
          {["written", "saved"].includes(m.status) && (
            <div className="outcome">
              <small>
                {m.status === "written"
                  ? m.detail + " saved to Library"
                  : "Saved to Library"}
              </small>
              <button onClick={library}>Open Library</button>
            </div>
          )}
          {m.status === "review" && (
            <div className="bubble" role="group" aria-label="Review needed">
              <b>
                {m.ticket
                  ? "Create Reply-" +
                    m.ticket +
                    ".txt in " +
                    chat.name +
                    "’s Library?"
                  : "Save to " + chat.name + "’s Library?"}
              </b>
              {m.ticket && (
                <small>
                  Local text file · One-time approval · Expires in 5 minutes
                </small>
              )}
              <div className="reply">{m.detail}</div>
              <div className="actions">
                <button
                  disabled={chat.sending}
                  className="white"
                  onClick={() =>
                    m.ticket
                      ? chat.post("write", m.id, undefined, m.ticket)
                      : chat.post("saved", m.id)
                  }
                >
                  Allow once
                </button>
                <button
                  disabled={chat.sending}
                  onClick={() => chat.post("denied", m.id)}
                >
                  Deny
                </button>
              </div>
            </div>
          )}
          {["interrupted", "expired", "cancelled", "denied", "error"].includes(
            m.status,
          ) &&
            !(m.status === "cancelled" && planFor(teams, m.id)) && (
              <div className="outcome">
                <small>{m.detail}</small>
                {reuse &&
                  m === chat.last &&
                  ["interrupted", "expired", "error"].includes(m.status) && (
                    <button onClick={() => reuse(m.prompt)}>
                      Edit and try again
                    </button>
                  )}
              </div>
            )}
        </div>
      ))}
      {chat.error && <small role="alert">{chat.error}</small>}
    </>
  );
}
