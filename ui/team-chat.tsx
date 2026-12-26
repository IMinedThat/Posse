import {
  cloneElement,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";
import { createPortal } from "react-dom";
import { ChevronLeft } from "lucide-react";
import { Face, type FaceProps } from "./avatar.tsx";
import { ReplyBody } from "./chat.tsx";
import { useEscape } from "./escape.ts";
import {
  ask,
  exchanged,
  going,
  type Exchanged,
  type Handoff,
  Refused,
  standing,
} from "./handoffs.ts";
import { PeopleHere, Written } from "./mentions.tsx";
import { nameStyle } from "./people.tsx";
import { repeat } from "./repeat.ts";
import "./team-chat.css";

type Looks = {
  name: string;
  style?: CSSProperties;
  face: ReactElement<FaceProps>;
};
// How a bot looks now. One that was removed keeps what the record says.
function useLooks() {
  const people = useContext(PeopleHere);
  return (bot: string, record?: Handoff): Looks => {
    const who = people?.bots.get(bot);
    const avatar = record?.avatar ?? 0;
    return {
      name: who?.name ?? record?.name ?? "Removed bot",
      style: who ? who.style : nameStyle(avatar, record?.color),
      face: cloneElement(
        who?.face ?? <Face id={avatar} color={record?.color} />,
        { inline: true, animated: false, signal: "" },
      ),
    };
  };
}
const moving = (face: ReactElement<FaceProps>, h: Handoff) =>
  h.status === "working"
    ? cloneElement(face, {
        animated: true,
        signal: "working",
        run: h.id,
        feeling: "focused",
      })
    : face;

// One quiet line for each bot that got a message, under the words that led to
// it. What it says about how that went is only what Posse has on record.
export function HandoffLine({
  handoff: h,
  open,
}: {
  handoff: Handoff;
  open: (h: Handoff, source: HTMLElement) => void;
}) {
  const { name, style, face } = useLooks()(h.target, h);
  // Read out when it changes, but not for everything in an old chat.
  const [live, follow] = useState(going(h));
  useEffect(() => {
    if (going(h)) follow(true);
  }, [h.status]);
  return (
    <div className="handoff" data-status={h.status}>
      <button
        type="button"
        data-handoff={h.id}
        aria-label={`Messaged ${name}, ${standing[h.status]}. Show their conversation`}
        title="Show their conversation"
        onClick={(e) => open(h, e.currentTarget)}
      >
        <span>Messaged</span>
        {moving(face, h)}
        <b style={style}>{name}</b>
        <span className="handoff-state">· {standing[h.status]}</span>
      </button>
      {live && (
        <span className="sr-only" role="status">
          {name + ": " + standing[h.status]}
        </span>
      )}
    </div>
  );
}

const clock = (created: string) => {
  const date = new Date(created);
  return Number.isNaN(+date)
    ? ""
    : date.toLocaleString(undefined, {
        ...(date.toDateString() !== new Date().toDateString() && {
          month: "short",
          day: "numeric",
        }),
        hour: "numeric",
        minute: "2-digit",
      });
};
const closings: Record<Handoff["status"], (name: string) => string> = {
  queued: (name) => `${name} hasn’t started yet.`,
  working: (name) => `${name} is working on it.`,
  replied: () => "",
  failed: (name) => `${name} couldn’t finish.`,
  cancelled: (name) => `${name} was stopped before finishing.`,
  interrupted: (name) => `${name} was interrupted before finishing.`,
};

// What two bots wrote to each other for one message of the person. It lies
// over the chat, which stays as it is below, with its place and its draft.
export function TeamChat({
  handoff: h,
  host,
  opener,
  heard,
  close,
}: {
  handoff: Handoff;
  // The pane of the chat it was opened from.
  host: HTMLElement;
  opener: HTMLElement;
  heard: (h: Handoff) => void;
  close: () => void;
}) {
  const looks = useLooks();
  const from = looks(h.source),
    to = looks(h.target, h);
  const pane = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [messages, write] = useState<Exchanged[]>();
  const [problem, fail] = useState<"" | "lost" | "gone">("");
  const [attempt, again] = useState(0);
  const active = going(h);
  useEffect(() => {
    let current = true,
      newest = 0;
    async function read() {
      const turn = ++newest;
      try {
        const found = exchanged(
          await ask(h.source, { op: "handoffHistory", id: h.id }),
          h,
        );
        if (!current || turn !== newest) return;
        write((old) =>
          JSON.stringify(old) === JSON.stringify(found.messages)
            ? old
            : found.messages,
        );
        fail("");
        heard(found.handoff);
      } catch (e) {
        if (!current || turn !== newest) return;
        fail(
          e instanceof Refused && [400, 403, 404, 409, 410].includes(e.status)
            ? "gone"
            : "lost",
        );
      }
    }
    void read();
    // A finished conversation has nothing more to say.
    const stop = active ? repeat(read, 3000, Infinity) : undefined;
    return () => {
      current = false;
      stop?.();
    };
  }, [h.id, h.status, attempt]);

  // Everything below it rests while it is open.
  useLayoutEffect(() => {
    const own = pane.current!;
    const rested = new Map<HTMLElement, boolean>();
    const rest = () => {
      for (const el of host.children)
        if (el instanceof HTMLElement && el !== own && !rested.has(el)) {
          rested.set(el, el.inert);
          el.inert = true;
        }
    };
    const added = new MutationObserver(rest);
    added.observe(host, { childList: true });
    rest();
    own.querySelector<HTMLElement>(".team-chat-close")?.focus({
      preventScroll: true,
    });
    return () => {
      added.disconnect();
      for (const [el, before] of rested) el.inert = before;
      // Back to the line it was opened from, unless the person went elsewhere.
      const at = document.activeElement;
      if (at && at !== document.body && !own.contains(at)) return;
      const line = opener.isConnected
        ? opener
        : host.querySelector<HTMLElement>(`[data-handoff="${h.id}"]`);
      (line ?? host.querySelector<HTMLElement>(".composer textarea"))?.focus({
        preventScroll: true,
      });
    };
  }, [host]);
  // A window on top of all this closes first.
  useEscape(true, () => {
    if (pane.current?.closest("[inert]")) return false;
    close();
  });

  // New words stay in sight for as long as the reader is at the end.
  const following = useRef(active);
  useLayoutEffect(() => {
    if (following.current && list.current)
      list.current.scrollTop = list.current.scrollHeight;
  }, [messages, h.status]);

  const ending = closings[h.status](to.name);
  return createPortal(
    <section
      ref={pane}
      className="team-chat"
      aria-label={`Conversation between ${from.name} and ${to.name}`}
    >
      <div className="team-chat-bar" data-tauri-drag-region="deep">
        <button
          type="button"
          className="team-chat-back"
          aria-label={"Back to " + from.name}
          title={"Back to " + from.name}
          onClick={close}
        >
          <ChevronLeft />
        </button>
        <span className="team-chat-faces">
          {from.face}
          {to.face}
        </span>
        <div>
          <h2>
            <span>{from.name}</span> <i>and</i> <span>{to.name}</span>
          </h2>
          <small>
            <span role="status">{standing[h.status]}</span> · Read only
          </small>
        </div>
        <button type="button" className="team-chat-close" onClick={close}>
          Close chat
        </button>
      </div>
      <div
        ref={list}
        className="team-chat-messages"
        role="group"
        aria-label="Messages"
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          following.current =
            active && el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
      >
        {messages?.map((m, i) => {
          const who = m.from === h.source ? from : to;
          const first = messages[i - 1]?.from !== m.from;
          return (
            <div
              key={m.id}
              className="team-chat-message"
              data-side={m.from === h.source ? "source" : "target"}
              data-first={first || undefined}
            >
              {first && (
                <div className="team-chat-who">
                  {who.face}
                  <b style={who.style}>{who.name}</b>
                  <time dateTime={m.created}>{clock(m.created)}</time>
                </div>
              )}
              <Written.Provider value={m.created}>
                <ReplyBody text={m.text} />
              </Written.Provider>
            </div>
          );
        })}
        {!messages && !problem && <p className="team-chat-note">Loading…</p>}
        {messages && !messages.length && !ending && (
          <p className="team-chat-note">No messages were kept.</p>
        )}
        {messages && ending && (
          <p className="team-chat-note" data-status={h.status}>
            {h.status === "working" && moving(to.face, h)}
            {ending}
          </p>
        )}
        {problem && (
          <div className="team-chat-note" role="alert">
            {problem === "gone"
              ? "This conversation isn’t available anymore."
              : messages
                ? "Couldn’t check for new messages."
                : "Couldn’t load this conversation."}
            {problem === "lost" && (
              <button type="button" onClick={() => again((n) => n + 1)}>
                Try again
              </button>
            )}
          </div>
        )}
      </div>
    </section>,
    host,
  );
}
