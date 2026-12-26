import { refreshSide, sidePollDelay, type History } from "./side-chat.ts";
import { plain } from "./plain.ts";
import { ArrowUp, ChevronLeft, Pencil, Square } from "lucide-react";
import { useEffect, useState, useLayoutEffect, useRef } from "react";
import { endings } from "../controller/endings.ts";
import { api, post } from "./bots.tsx";
type Thread = { latest?: string; id: string; name: string; anchor?: string };
export type Side = {
  name?: string;
  id?: string;
  anchor?: string;
  quote?: string;
  rewind?: boolean;
};
function readLocal(key: string) {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}
function remember(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* Storage can be disabled or full. */
  }
}

// Only restore IDs confirmed by the owning workspace. Never persist quotes or replies.
export function useSideChat(bot: string, scope: string) {
  const [current, set] = useState<{ scope: string; side?: Side }>();
  useEffect(() => {
    let alive = true;
    const saved = scope && readLocal(scope + "active");
    set(undefined);
    if (saved) {
      api("threads", bot, { op: "list" })
        .then(({ items }) => {
          if (!alive || saved !== readLocal(scope + "active")) return;
          const side = items.find((t: Thread) => t.id === saved);
          if (side) set({ scope, side });
          else remember(scope + "active", "");
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [scope, bot]);
  function select(side?: Side) {
    if (scope) remember(scope + "active", side?.id ?? "");
    set({ scope, side });
  }
  return [current?.scope === scope ? current.side : undefined, select] as const;
}

export function Threads({
  scope,
  bot,
  select,
}: {
  scope: string;
  bot: string;
  select: (s: Side) => void;
}) {
  const [rows, set] = useState<Thread[]>([]);
  useEffect(() => {
    let alive = true;
    api("threads", bot, { op: "list" })
      .then((r) => {
        if (alive) set(r.items);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [bot]);
  return (
    <>
      <h5>Side chats</h5>
      <div className="block">
        <button className="entry" onClick={() => select({})}>
          New side chat
        </button>
        {rows.map((t) => (
          <button key={t.id} className="entry" onClick={() => select(t)}>
            {t.name}
            {t.latest && readLocal(scope + t.id + ".seen") !== t.latest && (
              <span aria-label="Unread" className="thread-unread">
                {" "}
                ●
              </span>
            )}
            {readLocal(scope + t.id + ".draft") && <small> · Draft</small>}
          </button>
        ))}
      </div>
    </>
  );
}
const lost = "Couldn’t load the side chat. Reopen it from Library.";
export function SideChat({
  scope,
  disconnected,
  bot,
  side,
  select,
  close,
  revision,
  generation,
  plan,
}: {
  scope: string;
  disconnected: boolean;
  bot: string;
  plan: boolean;
  side: Side;
  select: (side: Side) => void;
  close: () => void;
  revision?: number;
  generation?: number;
}) {
  const pane = useRef<HTMLDivElement>(null);
  const restored = useRef("");
  const draftKey = scope + (side.id ?? side.anchor ?? "new") + ".draft";
  const [review, second] = useState(false);
  const [rewind, includeEarlier] = useState(false);
  const [title, rename] = useState(side.name ?? ""),
    [editing, edit] = useState(false);
  const id = side.id,
    [snapshot, set] = useState<{
      items: History["items"];
      generation?: number;
    }>({ items: [] }),
    [text, write] = useState(() => readLocal(draftKey).slice(0, 4000)),
    [busy, lock] = useState(false),
    [error, fail] = useState("");
  const items = snapshot.generation === generation ? snapshot.items : [];
  const last = items.at(-1),
    running = last && ["queued", "running"].includes(last.status);
  useLayoutEffect(() => {
    if (!id || !last || !pane.current) return;
    if (restored.current !== id) {
      restored.current = id;
      pane.current.scrollTop = Number(readLocal(scope + id + ".scroll")) || 0;
    }
    if (!document.hidden)
      remember(scope + id + ".seen", last.id + ":" + last.status);
    function visible() {
      if (!document.hidden && last)
        remember(scope + id + ".seen", last.id + ":" + last.status);
    }
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, [scope, id, last]);
  useEffect(() => {
    if (!id || busy || disconnected) return;
    // Only reuse a cursor during uninterrupted polling. A reconnect, a new
    // generation or a send needs an authoritative view of the earlier turns.
    let active = true,
      current: History = { items },
      request: AbortController,
      timer: number;
    async function read() {
      request = new AbortController();
      let failed = false;
      try {
        const next = await refreshSide(current, async (after) => {
          const timeout = window.setTimeout(() => request.abort(), 20000);
          try {
            const response = await post(
              "threads",
              bot,
              { op: "read", thread: id, after },
              request.signal,
            );
            if (!response.ok) throw response;
            return await response.json();
          } finally {
            clearTimeout(timeout);
          }
        });
        if (!active) return;
        current = next;
        set({ items: next.items, generation });
        fail((old) => (old === lost ? "" : old));
      } catch (error) {
        if (!active) return;
        fail(lost);
        if (
          error instanceof Response &&
          [401, 403, 404, 409, 410, 426].includes(error.status)
        ) {
          set({ items: [] });
          return;
        }
        current = { items: current.items };
        failed = true;
      }
      const delay = sidePollDelay(current, failed);
      if (delay) timer = window.setTimeout(read, delay);
    }
    void read();
    return () => {
      active = false;
      request.abort();
      clearTimeout(timer);
    };
  }, [id, bot, busy, disconnected, generation]);
  return (
    <div
      className="profile side-chat"
      ref={pane}
      onScroll={(e) => {
        if (id && restored.current === id)
          remember(scope + id + ".scroll", String(e.currentTarget.scrollTop));
      }}
    >
      <button className="side-back" aria-label="Back" onClick={close}>
        <ChevronLeft />
      </button>
      {editing ? (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const name = String(
              new FormData(e.currentTarget).get("title"),
            ).trim();
            try {
              await api("threads", bot, {
                op: "rename",
                thread: id,
                previous: title,
                name,
              });
              rename(name);
              select({ ...side, name });
              edit(false);
              fail("");
            } catch {
              fail("Check the name or reopen the chat if it changed.");
            }
          }}
        >
          <input
            aria-label="Chat name"
            name="title"
            defaultValue={title}
            required
            maxLength={80}
          />
          <button>Save name</button>
          <button type="button" onClick={() => edit(false)}>
            Cancel
          </button>
        </form>
      ) : id ? (
        <h3>
          <button
            title="Rename chat"
            aria-label="Rename chat"
            onClick={() => edit(true)}
          >
            {title} <Pencil size={14} />
          </button>
        </h3>
      ) : (
        <h3>Side chat</h3>
      )}
      <small>
        {!plan && "Local only · "}Uses this thread and the selected exchange.
      </small>
      {!id && side.anchor && !rewind && (
        <label>
          <input
            type="checkbox"
            checked={review}
            onChange={(e) => second(e.target.checked)}
          />
          Get an independent review
        </label>
      )}
      {!id && review && (
        <small>
          Enter the review criteria below. One pass, using only the selected
          exchange. Requires a second installed model.
        </small>
      )}
      {!id && side.anchor && !review && (
        <label>
          <input
            type="checkbox"
            checked={rewind}
            onChange={(e) => includeEarlier(e.target.checked)}
          />
          Rewind to this reply
        </label>
      )}
      {!id && rewind && (
        <small>
          Start a new branch with up to six earlier chat exchanges through this
          reply. Original history stays intact. External actions are never
          replayed or undone. Only regular chat replies support rewind.
        </small>
      )}
      {!id && side.quote && <blockquote>{plain(side.quote, 400)}</blockquote>}
      {items.map((t, i) => (
        <div key={t.id} className="side-turn" data-context={t.anchor}>
          {t.anchor && !items[i - 1]?.anchor && <small>From your chat</small>}
          <p className="mine">{t.prompt}</p>
          {t.reply && <p>{t.reply}</p>}
          {t.status !== "done" && (
            <small role="status">
              {{
                queued: "Waiting to start",
                running: "Thinking",
                cancelled: "Stopped",
                interrupted: "Interrupted. Ask again.",
                error: t.why ?? endings.unknown.text,
              }[t.status] ?? (t.reply ? "" : t.status)}
            </small>
          )}
          {t.selection && (
            <small>
              {t.selection} · {t.model}
            </small>
          )}
        </div>
      ))}
      <form
        className="side-composer"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!text.trim() || busy || running) return;
          lock(true);
          fail("");
          const thread = id ?? crypto.randomUUID();
          try {
            await api("threads", bot, {
              op: id ? "reply" : "start",
              thread,
              id: crypto.randomUUID(),
              text,
              anchor: side.anchor,
              rewind,
              review: !id && review,
              generation,
              revision,
            });
            if (readLocal(draftKey) === text) remember(draftKey, "");
            if (!id && pane.current)
              select({ id: thread, name: text.slice(0, 80) });
            write("");
          } catch {
            fail(
              "Check this bot’s connection and wait for any active reply to finish.",
            );
          } finally {
            lock(false);
          }
        }}
      >
        <textarea
          aria-label="Side question"
          maxLength={4000}
          placeholder={
            !id && review ? "What should it check?" : "Ask a side question"
          }
          rows={2}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey))
              e.currentTarget.form?.requestSubmit();
          }}
          value={text}
          disabled={busy}
          onChange={(e) => {
            write(e.target.value);
            remember(draftKey, e.target.value);
          }}
        />
        {!running ? (
          <button aria-label="Ask" disabled={busy || !text.trim()}>
            <ArrowUp />
          </button>
        ) : (
          <button
            type="button"
            aria-label="Stop side reply"
            onClick={() =>
              api("cancelled", bot, { id: last.id }).catch(() =>
                fail("Already finished."),
              )
            }
          >
            <Square fill="currentColor" />
          </button>
        )}
      </form>
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
