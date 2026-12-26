import { roomResponder } from "../controller/router.ts";
import { included } from "../controller/providers.ts";
import { MessageField, ReplyBody } from "./chat.tsx";
import {
  memo,
  useEffect,
  useLayoutEffect,
  type RefObject,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import {
  ArrowUp,
  ChevronLeft,
  ChevronsLeft,
  ChevronsRight,
  UsersRound,
  Copy,
  Trash2,
} from "lucide-react";
import { endings } from "../controller/endings.ts";
import { modelName, modelOf, type Roster } from "./bots.tsx";
import { ending } from "./presence.ts";
import { repeat } from "./repeat.ts";
import { unless } from "./thread.ts";
type Bots = Roster["bots"];
type Member = { id: string; role: string };
type Room = { id: string; name: string; members: Member[]; active: string[] };
type Answer = {
  id: string;
  conversation: string;
  speaker: string;
  model: string;
  status: string;
  // How it ended. Absent on an older controller.
  reason?: string | null;
  why?: string | null;
  reply?: string;
};
type Round = {
  id: string;
  question: string;
  summary: boolean;
  answers: Answer[];
};
const states: Record<string, string> = {
  queued: "Waiting",
  running: "Thinking",
  cancelled: "Stopped",
  interrupted: "Interrupted",
};
const describe = (a: Answer) =>
  a.status === "done"
    ? modelName(a.model)
    : a.status === "error"
      ? ending(a).label
      : (states[a.status] ?? a.status);
const running = (a: Answer) => ["running", "queued"].includes(a.status);
async function request(data: object) {
  const r = await fetch("/rooms", {
    method: "POST",
    headers: { authorization: "Bearer " + sessionStorage.workspace },
    body: JSON.stringify(data),
  });
  if (!r.ok)
    throw Error(
      r.status === 409 && "op" in data && data.op === "create"
        ? "Choose a different group name."
        : r.status === 409
          ? "A bot is busy or the discussion changed. Review the latest replies and try again."
          : r.status === 403
            ? "A bot that uses an API key can’t reply here, because every reply would be billed. Change its connection in Bot settings."
            : "Choose two to four bots and use plain text without slash commands.",
    );
  return r.json();
}
type Draft = { text: string; target: string };
export function useRooms(live: boolean, last = "") {
  const [drafts, save] = useState<Record<string, Draft>>({});
  const [rooms, set] = useState<Room[]>([]),
    [selected, select] = useState(last),
    [loaded, load] = useState(false);
  const seq = useRef(0);
  async function refresh() {
    const n = ++seq.current;
    try {
      const rows = await request({ op: "list" });
      if (n === seq.current) {
        set(unless(rows));
        load(true);
      }
      return rows as Room[];
    } catch {}
  }
  useEffect(() => {
    if (!live) return;
    void refresh();
    return repeat(refresh, 4000);
  }, [live]);
  function enter(room: Room) {
    seq.current++;
    set((old) =>
      old.some((item) => item.id === room.id) ? old : [...old, room],
    );
    select(room.id);
  }
  return {
    rooms,
    draft: drafts[selected] ?? { text: "", target: "" },
    edit: (value: Draft) => save((old) => ({ ...old, [selected]: value })),
    active: rooms.find((r) => r.id === selected),
    // The group from last time, before it is known whether it still exists.
    opening: live && !!selected && !loaded,
    enter,
    leave: () => select(""),
    refresh,
  };
}
export function CreateRoom({
  bots,
  created,
}: {
  bots: Bots;
  created: (room: Room) => void;
}) {
  const [name, type] = useState(""),
    [members, pick] = useState<Member[]>([]),
    [error, fail] = useState(""),
    [busy, lock] = useState(false);
  return (
    <form
      className="work bot-options create-room"
      onSubmit={async (e) => {
        e.preventDefault();
        lock(true);
        try {
          created({
            ...(await request({ op: "create", name, members })),
            active: [],
          });
        } catch (e) {
          fail(String(e));
          lock(false);
        }
      }}
    >
      <input
        aria-label="Group name"
        maxLength={40}
        placeholder="Group name"
        value={name}
        onChange={(e) => type(e.target.value)}
      />
      <small>
        Choose 2–4 bots. Give each a role for this chat. Private instructions,
        memories and tools stay out.
      </small>
      {bots.map((b) => {
        const m = members.find((x) => x.id === b.id);
        return (
          <div key={b.id}>
            <button
              type="button"
              aria-pressed={!!m}
              disabled={!included(b.auth) || (!m && members.length === 4)}
              onClick={() =>
                pick(
                  m
                    ? members.filter((x) => x !== m)
                    : [...members, { id: b.id, role: "" }],
                )
              }
            >
              {b.name}
              <small>
                {!included(b.auth) ? "Uses an API key" : m ? "✓" : modelOf(b)}
              </small>
            </button>
            {m && (
              <input
                aria-label={"Role for " + b.name}
                maxLength={120}
                placeholder="Role in this chat (optional)"
                value={m.role}
                onChange={(e) =>
                  pick(
                    members.map((x) =>
                      x === m ? { ...m, role: e.target.value } : x,
                    ),
                  )
                }
              />
            )}
          </div>
        );
      })}
      {error && <small role="alert">{error}</small>}
      <button
        className="white"
        disabled={busy || !name.trim() || members.length < 2}
      >
        Create group
      </button>
    </form>
  );
}
type RoundProps = {
  bots: Bots;
  Face: ComponentType<{ id: number; color?: string | null }>;
  busy: boolean;
  stop: RefObject<(id: string) => void>;
  fail: (message: string) => void;
  follow: RefObject<boolean>;
};

// Typing leaves the whole list alone. When a reply arrives, earlier rounds
// keep their references and only the changed round needs to render.
const Rounds = memo(function Rounds({
  rows,
  ...props
}: RoundProps & { rows?: Round[] }) {
  return rows?.map((q) => (
    <DiscussionRound
      key={q.id}
      q={q}
      {...props}
      busy={props.busy && q.answers.some(running)}
    />
  ));
});

const DiscussionRound = memo(function DiscussionRound({
  q,
  bots,
  Face,
  busy,
  stop,
  fail,
  follow,
}: RoundProps & { q: Round }) {
  return (
    <div className="round">
      <p className="mine">{q.summary ? "Summarize the replies" : q.question}</p>
      {q.answers.map((a) => {
        const bot = bots.find((b) => b.id === a.conversation);
        return (
          <div
            className="answer"
            data-status={a.status}
            key={a.id}
            tabIndex={-1}
            id={"turn-" + a.id}
            onFocus={() => {
              follow.current = false;
            }}
          >
            <div>
              <Face color={bot?.color} id={bot?.avatar ?? 0} />
              <strong>{a.speaker}</strong>
              <small>{describe(a)}</small>
              {running(a) ? (
                <button
                  aria-label={"Stop " + a.speaker}
                  disabled={busy}
                  onClick={() => stop.current(a.id)}
                >
                  Stop
                </button>
              ) : (
                a.reply && (
                  <button
                    aria-label={"Copy " + a.speaker + " reply"}
                    onClick={() =>
                      void navigator.clipboard
                        .writeText(a.reply!)
                        .catch(() =>
                          fail("Select the text to copy this reply."),
                        )
                    }
                  >
                    <Copy />
                  </button>
                )
              )}
            </div>
            {a.reply && <ReplyBody text={a.reply} />}
            {a.status === "error" && (
              <small>{a.why ?? endings.unknown.text}</small>
            )}
          </div>
        );
      })}
    </div>
  );
});

export function Discussion({
  room,
  draft: message,
  edit,
  bots,
  panel,
  open,
  menu,
  leave,
  Face,
  refresh,
  children,
}: {
  room: Room;
  draft: Draft;
  edit: (value: Draft) => void;
  bots: Bots;
  panel: boolean;
  open: (x: boolean) => void;
  menu: (x: boolean) => void;
  leave: () => void;
  Face: RoundProps["Face"];
  refresh: () => Promise<unknown>;
  children?: ReactNode;
}) {
  const [rows, set] = useState<Round[]>(),
    [error, fail] = useState(""),
    [offline, lost] = useState(false),
    [busy, lock] = useState(false),
    [lead, assign] = useState(room.members[0]?.id ?? ""),
    [confirm, ask] = useState(false);
  const { text: draft, target } = message;
  const type = (text: string) => edit({ text, target });
  const pick = (target: string) => edit({ text: draft, target });
  const cursor = useRef<string | undefined>(undefined);
  const scroll = useRef<HTMLElement>(null),
    follow = useRef(true),
    seq = useRef(0);
  const last = rows?.at(-1),
    working = !!last?.answers.some(running);
  const member = (id: string) => bots.find((b) => b.id === id);
  const answers = (id: string) =>
    bots.some((b) => b.id === id && included(b.auth));
  async function read() {
    const n = ++seq.current;
    try {
      const after = cursor.current;
      const next: Round[] = await request({ op: "read", room: room.id, after });
      if (n === seq.current) {
        cursor.current = next.at(-1)?.id;
        set((old) => {
          const previous = old?.at(-1);
          if (!after || !old || previous?.id !== after) return next;
          if (next.length === 1 && unless(next[0])(previous) === previous)
            return old;
          return [...old.slice(0, -1), ...next];
        });
        lost(false);
      }
    } catch {
      if (n === seq.current) lost(true);
    }
  }
  useEffect(() => {
    void read();
    const stop = repeat(read, working ? 500 : 2500, Infinity);
    return () => {
      stop();
      seq.current++;
    };
  }, [working]);
  useEffect(() => {
    if (follow.current && scroll.current)
      scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [rows]);
  const auto = target === "auto";
  const responder = auto
    ? roomResponder(
        draft,
        room.members.flatMap((m) => {
          const b = member(m.id);
          return b && included(b.auth)
            ? [{ id: m.id, name: b.name, role_label: m.role }]
            : [];
        }),
        lead,
      )
    : target;
  const missing = target && !auto && !room.members.some((m) => m.id === target);
  async function act(op: string, id = crypto.randomUUID() as string) {
    lock(true);
    fail("");
    let deleted = false;
    try {
      await request({
        op,
        room: room.id,
        id,
        after: last?.id ?? null,
        target:
          op === "summarize"
            ? lead
            : op === "ask"
              ? responder || undefined
              : undefined,
        ...(op === "ask" && auto ? { auto: true, lead } : {}),
        text: op === "ask" ? draft : undefined,
      });
      if (op === "ask") type("");
      if (op === "delete") {
        deleted = true;
        type("");
        leave();
        void refresh();
        return;
      }
      follow.current = true;
      void refresh();
    } catch (e) {
      fail(String(e));
    } finally {
      if (!deleted) await read();
      lock(false);
    }
  }
  // Stop belongs to the answer, but must act on the latest committed room.
  const stop = useRef((id: string) => void act("stop", id));
  useLayoutEffect(() => {
    stop.current = (id) => void act("stop", id);
  });
  useEffect(() => ask(false), [last?.id]);
  useEffect(() => {
    if (!room.members.some((m) => m.id === lead))
      assign(room.members[0]?.id ?? "");
  }, [room.members, lead, target]);
  const disabled = !rows || busy || working || offline;
  const cannotAsk = disabled || (auto && !responder) || !!missing;
  const options = room.members.map((m) => (
    <option key={m.id} disabled={!answers(m.id)} value={m.id}>
      {member(m.id)?.name}
    </option>
  ));
  return (
    <>
      <section className="discussion">
        <header data-tauri-drag-region="deep">
          <button
            className="mobile"
            aria-label="Bots"
            onClick={() => menu(true)}
          >
            <ChevronLeft />
          </button>
          <UsersRound />
          <b>{room.name}</b>
          <small>{working ? "Working…" : room.members.length + " bots"}</small>
          {!panel && (
            <button aria-label="Show details" onClick={() => open(true)}>
              <ChevronsLeft />
            </button>
          )}
        </header>
        {children}
        <article
          ref={scroll}
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 70;
          }}
        >
          <div className="fill" />
          {rows?.length === 0 && (
            <div className="room-intro">
              <div>
                {room.members.map((m) => (
                  <Face
                    key={m.id}
                    color={member(m.id)?.color}
                    id={member(m.id)?.avatar ?? 0}
                  />
                ))}
              </div>
              <h3>{room.name}</h3>
              <small>
                Ask everyone at once or choose one bot below. Follow-ups include
                the last question and completed replies.
              </small>
            </div>
          )}
          <Rounds
            rows={rows}
            bots={bots}
            Face={Face}
            busy={busy}
            stop={stop}
            fail={fail}
            follow={follow}
          />
        </article>
        {(error || offline) && (
          <small role="alert">
            {offline ? "Reconnecting to group chat…" : error}
          </small>
        )}
        {auto && (
          <small role="status">
            {responder
              ? "Reply from " +
                member(responder)?.name +
                " · Lead for ties is " +
                member(lead)?.name
              : "Choose an available participant or check the mention."}
          </small>
        )}
        {!room.members.length ? (
          <small>
            This group has no remaining bots. You can still read its replies.
          </small>
        ) : (
          <form
            className="composer"
            onSubmit={(e) => {
              e.preventDefault();
              if (!cannotAsk && draft.trim()) void act("ask");
            }}
          >
            <select
              aria-label="Ask"
              disabled={busy}
              value={target}
              onChange={(e) => pick(e.target.value)}
            >
              {missing && (
                <option value={target} disabled>
                  Choose again
                </option>
              )}
              <option value="">Everyone</option>
              <option value="auto">Auto</option>
              {options}
            </select>
            <MessageField
              name={room.name}
              value={draft}
              change={type}
              limit={1200}
              disabled={busy}
            />
            <button aria-label="Send" disabled={cannotAsk || !draft.trim()}>
              <ArrowUp />
            </button>
          </form>
        )}
      </section>
      {panel && (
        <aside className="details room-details">
          <div className="bar" data-tauri-drag-region="deep">
            Group chat
            <button aria-label="Hide details" onClick={() => open(false)}>
              <ChevronsRight />
            </button>
          </div>
          <div className="profile">
            <h3>{room.name}</h3>
            <h5>Participants</h5>
            <div className="block">
              {room.members.map((m) => {
                const b = member(m.id),
                  answer = last?.answers.find((a) => a.conversation === m.id);
                return (
                  <div className="entry" key={m.id}>
                    <Face color={b?.color} id={b?.avatar ?? 0} />
                    <span>
                      {b?.name}
                      <small>{m.role || "Participant"}</small>
                      <small>
                        {!b || !included(b.auth)
                          ? "Uses an API key · unavailable"
                          : answer
                            ? describe(answer)
                            : modelOf(b)}
                      </small>
                    </span>
                  </div>
                );
              })}
            </div>
            <h5>Bring replies together</h5>
            <div className="block">
              <small>The summary bot also handles ties in Auto.</small>
              <select
                aria-label="Summarize with"
                value={lead}
                onChange={(e) => assign(e.target.value)}
              >
                {options}
              </select>
              <button
                className="white"
                disabled={
                  disabled ||
                  last?.summary ||
                  !last?.answers.some((a) => a.status === "done") ||
                  !answers(lead)
                }
                onClick={() => void act("summarize")}
              >
                Summarize replies
              </button>
              <small>
                Follow-ups and summaries include up to 800 characters per
                completed reply from the last round. Asking one bot still adds
                its answer to the group. Private memory and tools stay out.
              </small>
            </div>
            {confirm ? (
              <div className="block">
                <small>
                  Delete this entire discussion and its usage records? Your
                  private chats will stay.
                </small>
                <button onClick={() => ask(false)}>Cancel</button>
                <button disabled={disabled} onClick={() => void act("delete")}>
                  Delete permanently
                </button>
              </div>
            ) : (
              <button
                className="entry"
                disabled={disabled}
                onClick={() => ask(true)}
              >
                <Trash2 /> Delete group chat
              </button>
            )}
          </div>
        </aside>
      )}
    </>
  );
}
