import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  useCallback,
} from "react";
import { History, ListFilter, Pin, PinOff, Search, Square } from "lucide-react";
import { type Roster, modelName } from "./bots.tsx";
import { plain } from "./plain.ts";
import type { Ended } from "./presence.ts";
import { repeat } from "./repeat.ts";
import { unless } from "./thread.ts";

export type Task = {
  id: string;
  status: string;
  conversation: string;
  room?: string;
  group_name?: string;
  name: string;
  avatar: number;
  color?: string | null;
  source: string;
  prompt: string;
  reply?: string;
  changed: string;
  stamp: string;
  unread: boolean;
  pinned: boolean;
  model?: string;
};
type Page = { items: Task[]; more: boolean };
type Cursor = { stamp: string; id: string };
type Counts = {
  current: Record<string, string>;
  activeRuns?: Record<string, string>;
  review: number;
  working: number;
  updates: number;
  updated?: string[];
  // How the last reply in a chat ended, until the chat is opened. Absent on an
  // older controller.
  ended?: Record<string, Ended>;
  // Bots waiting for an OK, with what they want to do. Absent on an older
  // controller.
  approvals?: Record<string, string>;
  // What each busy bot is doing, as its row can say it. Absent on an older
  // controller.
  doing?: Record<string, string>;
  // The last answer is kept while the controller is out of reach.
  stale?: boolean;
};
export const states: Record<string, string> = {
  coordinating: "Coordinating",
  review: "Review needed",
  done: "Completed",
  saved: "Saved",
  schedule: "Schedule",
  written: "File saved",
  // The answer is missing. What it changed before that may well have worked.
  error: "Unfinished",
  interrupted: "Interrupted",
  expired: "Expired",
  denied: "Denied",
  running: "Working",
  queued: "Queued",
  writing: "Saving",
  cancelled: "Cancelled",
};
async function request(body: object) {
  const r = await fetch("/tasks", {
    method: "POST",
    headers: { authorization: "Bearer " + sessionStorage.workspace },
    body: JSON.stringify(body),
  });
  if (!r.ok)
    throw Error(
      r.status === 409
        ? "This task changed. Check its current status."
        : "Couldn’t update tasks. Check the workspace connection.",
    );
  return r.json();
}
export function useTaskCounts(live: boolean, showing: boolean) {
  const [counts, set] = useState<Counts>();
  const latest = useRef(0);
  // The last event the counts include. It moves with every word any bot
  // writes, so it is kept apart from what redraws the window.
  const through = useRef<number>(undefined);
  const expiry = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stale = () =>
    set((old) => (old && !old.stale ? { ...old, stale: true } : old));
  // Only the newest request counts. An answer from before a chat was read would
  // bring its dot back.
  const refresh = useCallback(async () => {
    const turn = ++latest.current;
    try {
      const { through: last, ...next } = await request({ op: "counts" });
      if (turn === latest.current) {
        through.current = last;
        clearTimeout(expiry.current);
        set(unless(next));
        if (
          next.working ||
          next.review ||
          Object.keys(next.approvals ?? {}).length
        )
          expiry.current = setTimeout(stale, 5000);
      }
    } catch {
      if (turn === latest.current) stale();
    }
  }, []);
  // An older controller refuses this and keeps its dots until Mark page read.
  const read = useCallback(
    async (bot: string, through: number) => {
      try {
        const { changed } = await request({ op: "read", bot, through });
        if (changed) await refresh();
      } catch {}
    },
    [refresh],
  );
  // A question can close at any moment, and then nobody should see it anymore.
  const asking = Object.keys(counts?.approvals ?? {}).length > 0;
  useEffect(() => {
    if (!live) return;
    void refresh();
    const stop = asking
      ? repeat(refresh, 750, 750)
      : repeat(refresh, showing ? 1500 : 4000, 12_000);
    return () => {
      clearTimeout(expiry.current);
      latest.current++;
      stop();
    };
  }, [live, showing, asking, refresh]);
  return { counts, through, read };
}
export function HistoryButton({
  open,
  counts,
}: {
  open: () => void;
  counts?: Counts;
}) {
  // A bot that waits for an OK is still running, but there is nothing to wait
  // for except the person.
  const asking = Object.keys(counts?.approvals ?? {}).length;
  const review = (counts?.review ?? 0) + asking;
  const working = (counts?.working ?? 0) - asking;
  return (
    <button
      aria-label="Search chats"
      aria-keyshortcuts="Control+k Meta+k"
      title="Search chats (⌘ / Ctrl + K)"
      className="task-link"
      onClick={open}
    >
      <kbd>{navigator.platform.startsWith("Mac") ? "⌘K" : "Ctrl K"}</kbd>
      {counts && (
        <small aria-live="polite">
          {review
            ? review + " to review"
            : working > 0
              ? working + " working"
              : counts.updates
                ? counts.updates + " new"
                : ""}
        </small>
      )}
    </button>
  );
}

export function TaskInbox({
  initialQuery,
  initialBot,
  bots,
  Face,
  jump,
}: {
  initialQuery: string;
  initialBot: string;
  bots: Roster["bots"];
  Face: ComponentType<{ id: number; color?: string | null }>;
  // Goes to the message, and to the words that were searched for.
  jump: (item: Task, query: string) => Promise<void>;
}) {
  const [query, type] = useState(initialQuery),
    [filter, pick] = useState("All"),
    [bot, select] = useState(initialBot),
    [source, scope] = useState(""),
    [pages, move] = useState<Cursor[]>([]),
    [page, set] = useState<Page>(),
    [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [offline, lost] = useState(false),
    [revision, reload] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const before = pages.at(-1);
  useEffect(() => {
    let active = true;
    let latest = 0;
    async function refresh() {
      const turn = ++latest;
      try {
        const next = await request({
          op: "list",
          query,
          filter,
          source,
          bot,
          before,
        });
        if (active && turn === latest) {
          set(next);
          lost(false);
        }
      } catch {
        if (active && turn === latest) lost(true);
      }
    }
    const timer = window.setTimeout(refresh, query ? 200 : 0);
    const stop = repeat(refresh, 2000, Infinity);
    return () => {
      active = false;
      clearTimeout(timer);
      stop();
    };
  }, [query, filter, source, bot, before, revision]);
  useLayoutEffect(() => {
    set(undefined);
    fail("");
    if (list.current) list.current.scrollTop = 0;
  }, [query, filter, bot, source, before]);
  function reset() {
    move([]);
  }
  async function act(body: object, item?: Task) {
    lock(true);
    fail("");
    try {
      await request(body);
      if (item) await jump(item, query.trim());
    } catch (e) {
      fail(e instanceof Error ? e.message : "Reconnect and try again.");
    } finally {
      lock(false);
      reload((n) => n + 1);
    }
  }
  const seen = (items: Task[], item?: Task) =>
    act(
      { op: "seen", items: items.map(({ id, status }) => ({ id, status })) },
      item,
    );
  const updates = page?.items.filter((t) => t.unread) ?? [];
  const last = page?.items.at(-1);
  return (
    <div className="task-feed">
      <label>
        <Search />
        <input
          aria-label="Search messages"
          maxLength={160}
          placeholder="Search messages, replies and bots"
          value={query}
          onChange={(e) => {
            type(e.target.value);
            reset();
          }}
        />
      </label>
      <div className="task-filters">
        {["All", "Working", "Review", "Updates", "Issues", "Pinned"].map(
          (x) => (
            <button
              key={x}
              aria-pressed={x === filter}
              onClick={() => {
                pick(x);
                reset();
              }}
            >
              {x}
            </button>
          ),
        )}
      </div>
      <div className="task-choices">
        <select
          aria-label="Filter by bot"
          value={bot}
          onChange={(e) => {
            select(e.target.value);
            reset();
          }}
        >
          <option value="">All bots</option>
          {bots.map((b) => (
            <option value={b.id} key={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Task source"
          value={source}
          onChange={(e) => {
            scope(e.target.value);
            reset();
          }}
        >
          <option value="">All sources</option>
          {[
            "Chat",
            "Group",
            "Routine",
            "Delegation",
            "Computer",
            "Tool",
            "Inbox",
            "Library",
          ].map((x) => (
            <option key={x}>{x}</option>
          ))}
        </select>
        <button
          disabled={busy || !updates.length}
          onClick={() => void seen(updates)}
        >
          Mark page read
        </button>
      </div>
      {(error || offline) && (
        <small role="alert">
          {offline ? "Reconnecting to chat history…" : error}
        </small>
      )}
      <div className="task-list" ref={list}>
        {!page ? (
          <small>Searching…</small>
        ) : !page.items.length ? (
          <div className="task-empty">
            {filter === "Review"
              ? "Nothing needs approval."
              : filter === "Updates"
                ? "You’re caught up."
                : query || filter !== "All" || source || bot || pages.length
                  ? "No matching messages."
                  : "Your chats and routines will appear here."}
          </div>
        ) : (
          page.items.map((t) => (
            <div className="task-row" key={t.id} data-status={t.status}>
              <button
                className="task-open"
                disabled={busy}
                onClick={() => void seen([t], t)}
              >
                <Face color={t.color} id={t.avatar} />
                <span>
                  <span className="task-caption">
                    <b>{t.name}</b> {t.group_name || t.source}{" "}
                    {t.model && "· " + modelName(t.model)}
                  </span>
                  <span>{plain(t.prompt)}</span>
                  {t.reply && <small>{plain(t.reply)}</small>}
                  <small>
                    <strong>
                      {t.unread ? "● " : ""}
                      {states[t.status] ?? t.status}
                    </strong>{" "}
                    ·{" "}
                    {new Date(t.changed).toLocaleString(undefined, {
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                  </small>
                </span>
              </button>
              {["coordinating", "queued", "running"].includes(t.status) && (
                <button
                  disabled={busy}
                  aria-label={"Stop task for " + t.name}
                  title="Stop task"
                  onClick={() =>
                    void act({ op: "stop", id: t.id, status: t.status })
                  }
                >
                  <Square />
                </button>
              )}
              <button
                disabled={busy}
                aria-label={(t.pinned ? "Unpin " : "Pin ") + t.name + " task"}
                title={t.pinned ? "Unpin" : "Pin"}
                onClick={() =>
                  void act({ op: "pin", id: t.id, pinned: !t.pinned })
                }
              >
                {t.pinned ? <PinOff /> : <Pin />}
              </button>
            </div>
          ))
        )}
      </div>
      {(pages.length > 0 || page?.more) && (
        <div className="task-pages">
          <button
            disabled={!pages.length}
            onClick={() => move(pages.slice(0, -1))}
          >
            Newer
          </button>
          <button
            disabled={!page?.more || !last}
            onClick={() =>
              last && move([...pages, { id: last.id, stamp: last.stamp }])
            }
          >
            Older
          </button>
        </div>
      )}
    </div>
  );
}

// Share the history API so pinning from either view updates the same record.
export function usePins(bot: string, searching: boolean, last?: string) {
  const [revision, refresh] = useState(0);
  const [page, update] = useState<Page & { bot: string }>();
  const [error, fail] = useState("");
  const [pending, setPending] = useState("");
  useEffect(() => {
    if (!bot || searching) return;
    let current = true;
    async function load() {
      const items: Task[] = [];
      try {
        let before: Cursor | undefined;
        do {
          const next: Page = await request({
            op: "list",
            bot,
            filter: "Pinned",
            before,
          });
          if (!current) return;
          items.push(...next.items);
          if (!next.more) break;
          const { id, stamp } = next.items.at(-1)!;
          before = { id, stamp };
        } while (current);
        update({ bot, items, more: false });
      } catch {
        if (current) fail("Couldn’t load pinned messages.");
      }
    }
    void load();
    return () => {
      current = false;
    };
  }, [bot, searching, revision, last]);
  const items = page?.bot === bot ? page.items : [];
  const ids = new Set(items.map((t) => t.id));
  async function toggle(id: string) {
    if (pending) return;
    setPending(id);
    fail("");
    try {
      await request({ op: "pin", id, pinned: !ids.has(id) });
    } catch {
      fail("Couldn’t change that pin. Check your connection and try again.");
    } finally {
      setPending("");
      refresh((n) => n + 1);
    }
  }
  return { items, ids, toggle, pending, error, dismiss: () => fail("") };
}

const filterLabels: Record<string, string> = {
  Routine: "Routines",
  Chat: "Chat",
  Group: "Groups",
  Tool: "Tools",
  Computer: "Computer",
  Delegation: "Team",
  Library: "Library",
  Inbox: "Inbox",
};
export function Recent({
  bot,
  latest,
  jump,
}: {
  bot: string;
  latest: string;
  jump: (t: Task) => void;
}) {
  const [page, set] = useState<Page>();
  const [filter, scope] = useState("");
  const [limit, expand] = useState(7);
  const [failed, fail] = useState(false);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const p: Page = await request({ op: "list", bot, source: filter });
        if (active) {
          set(p);
          fail(false);
        }
      } catch {
        if (active) fail(true);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [bot, filter, latest]);
  if (!filter && page && !page.items.length && !failed) return null;
  return (
    <>
      <h5 className="recent-header">
        Recent
        <span className="recent-filter" data-active={filter || undefined}>
          {filter && filterLabels[filter]}
          <ListFilter aria-hidden="true" />
          <select
            aria-label="Filter recent activity"
            value={filter}
            onChange={(e) => {
              scope(e.target.value);
              expand(7);
              set(undefined);
            }}
          >
            <option value="">All activity</option>
            {[
              "Routine",
              "Chat",
              "Group",
              "Tool",
              "Computer",
              "Delegation",
              "Library",
              "Inbox",
            ].map((s) => (
              <option key={s} value={s}>
                {filterLabels[s]}
              </option>
            ))}
          </select>
        </span>
      </h5>
      <div className="activity-list">
        {failed ? (
          <small>Couldn’t load activity.</small>
        ) : page && !page.items.length ? (
          <small>Nothing here yet.</small>
        ) : (
          page?.items.slice(0, limit).map((t) => (
            <button
              className="entry"
              key={t.id}
              title={
                plain(t.prompt) + " · " + new Date(t.changed).toLocaleString()
              }
              onClick={() => jump(t)}
            >
              <History />
              <span>{plain(t.prompt.replace(/^\/(save|file) /, ""))}</span>
              {t.status !== "done" && (
                <small>{states[t.status] ?? t.status}</small>
              )}
            </button>
          ))
        )}
        {page && page.items.length > limit && (
          <button className="show-all" onClick={() => expand((n) => n + 7)}>
            Show more
          </button>
        )}
      </div>
    </>
  );
}
