import { RemoteLogin } from "./remote-login.tsx";
import { plain } from "./plain.ts";
import { delivery, type PendingMessage } from "../mobile/expo/outbox.ts";
import {
  EventFields,
  RunHistory,
  timing,
  type Source,
} from "./routine-review.tsx";
import type { Trigger, Kind } from "../controller/routine-triggers.ts";
import { wallNow } from "../controller/when.ts";
import { states, Recent, type Task } from "./tasks.tsx";
import { repeat } from "./repeat.ts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Bell, Clock3, X } from "lucide-react";
export type Schedule = Trigger & {
  event_binding?: string;
  reminder?: boolean;
  helpers?: string[];
  mail_digest?: boolean;
  changes_only?: boolean;
  local_model?: string | null;
  quiet?: string;
  published?: boolean;
  late?: boolean;
  exceptions?: string[];
  id: string;
  name: string;
  prompt: string;
  wall: string;
  daily: boolean;
  minutes?: number | null;
  until_day?: string | null;
  days?: number[] | null;
  enabled: boolean;
  zone: string;
  last_status?: string | null;
  revision?: string;
};
type Data = {
  routines: Schedule[];
  devices: {
    id: string;
    paired: boolean;
    file_approval: boolean;
    expires: string;
  }[];
  notices: { run: string; name: string; status: string; created: string }[];
};
async function call(
  path: string,
  body: object,
  token = sessionStorage.workspace,
) {
  const res = await fetch(path, {
    method: "POST",
    headers: { authorization: "Bearer " + token },
    body: JSON.stringify(body),
  });
  if (!res.ok)
    throw Error(
      res.status === 401
        ? "Pair again with a fresh code."
        : res.status === 409
          ? "This changed or the bot is busy. Reopen and try again."
          : "Check the prompt and choose a future time. Commands starting with / are unavailable.",
    );
  return res.json();
}
function api(bot: string, body: object) {
  return call("/routines?conversation=" + bot, body);
}
function useData(bot: string) {
  const [data, set] = useState<Data>(),
    [error, fail] = useState("");
  const revision = useRef(0);
  const refresh = async () => {
    const current = ++revision.current;
    try {
      const result = await api(bot, { op: "list" });
      if (current !== revision.current) return;
      set(result);
      fail("");
    } catch {
      if (current === revision.current) fail("Reconnecting…");
    }
  };
  useEffect(() => {
    void refresh();
    const stop = repeat(refresh, 5000, Infinity);
    return () => {
      revision.current++;
      stop();
    };
  }, [bot]);
  return { data, error, refresh };
}
export function Activity({
  latest,
  jump,
  reveal,
  bot,
  edit,
  children,
}: {
  bot: string;
  children?: ReactNode;
  reveal: () => void;
  latest: string;
  jump: (t: Task) => void;
  edit: (r?: Schedule) => void;
}) {
  const { data, error, refresh } = useData(bot);
  const [all, expand] = useState(false),
    [pending, lock] = useState(""),
    [problem, report] = useState("");
  function openRun(id: string) {
    reveal();
    jump({ id, conversation: bot } as Task);
  }
  async function toggle(r: Schedule) {
    lock(r.id);
    report("");
    try {
      await api(bot, {
        ...r,
        op: r.enabled ? "pause" : "resume",
        enabled: !r.enabled,
      });
      await refresh();
    } catch (e) {
      report((e as Error).message);
    } finally {
      lock("");
    }
  }
  return (
    <>
      {!!data?.routines.length && (
        <h5 className="schedule-heading">Scheduled</h5>
      )}
      {error && <small>{error}</small>}
      {problem && <small role="alert">{problem}</small>}
      {data &&
        (!data.routines.length ? null : (
          <div className="activity-list">
            {data.routines.slice(0, all ? undefined : 3).map((r) => (
              <div key={r.id}>
                <div className="schedule-line">
                  <button
                    className="entry"
                    title={r.name + " · " + r.zone}
                    onClick={() => edit(r)}
                  >
                    <Clock3 />
                    <span>
                      {r.name}
                      <small>{timing(r)}</small>
                      {r.quiet && <small>Last check · {plain(r.quiet)}</small>}
                    </span>
                  </button>
                  <button
                    role="switch"
                    aria-label={"Enable " + r.name}
                    aria-checked={r.enabled}
                    disabled={!!pending}
                    onClick={() => void toggle(r)}
                  />
                </div>
                <RunHistory bot={bot} id={r.id} jump={openRun} />
              </div>
            ))}
            {data.routines.length > 3 && (
              <button className="show-all" onClick={() => expand(!all)}>
                {all ? "Show less" : "Show all " + data.routines.length}
              </button>
            )}
          </div>
        ))}
      {children}
      {!!data?.notices.length && (
        <>
          <h5>Notifications</h5>
          <div className="block">
            {data.notices.map((n) => (
              <div key={n.run} className="line">
                <button className="entry" onClick={() => openRun(n.run)}>
                  <Bell />
                  <span>
                    {n.name}
                    <small>
                      {n.status === "done" ? "Reply ready" : n.status} ·{" "}
                      {new Date(n.created).toLocaleString()}
                    </small>
                  </span>
                </button>
                <button
                  aria-label={"Dismiss " + n.name}
                  onClick={() =>
                    void api(bot, { op: "seen", id: n.run }).then(
                      refresh,
                      refresh,
                    )
                  }
                >
                  <X size={15} />
                </button>
              </div>
            ))}
          </div>
        </>
      )}
      <Recent bot={bot} latest={latest} jump={jump} />
    </>
  );
}
export function Editor({
  initialPrompt,
  bot,
  item,
  close,
}: {
  bot: string;
  item?: Schedule;
  initialPrompt: string;
  close: () => void;
}) {
  const [r, set] = useState<Schedule>(
    () =>
      item ?? {
        id: crypto.randomUUID(),
        name: "",
        prompt: initialPrompt,
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        wall: "",
        enabled: true,
        daily: false,
      },
  );
  const [error, fail] = useState(""),
    [busy, lock] = useState(false),
    [confirm, ask] = useState(false);
  const [sources, links] = useState<Source[]>([]);
  const [models, options] = useState<{ id: string; label: string }[]>([]);
  useEffect(() => {
    let active = true;
    api(bot, { op: "list" })
      .then((r) => {
        if (active) {
          options(r.models ?? []);
          links(r.sources ?? []);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [bot]);
  const [calendarLink, setLink] = useState("");
  async function share(enable: boolean) {
    lock(true);
    fail("");
    try {
      const data = await api(bot, {
        op: enable ? "calendarOn" : "calendarOff",
        id: r.id,
        revision: r.revision,
      });
      set((current) => ({
        ...current,
        revision: data.revision,
        published: enable,
      }));
      setLink(
        data.token ? location.origin + "/calendar/" + data.token + ".ics" : "",
      );
    } catch (e) {
      fail((e as Error).message);
    } finally {
      lock(false);
    }
  }
  const save = async (op: string) => {
    lock(true);
    try {
      await api(bot, { ...r, op });
      close();
    } catch (e) {
      fail(String(e));
      lock(false);
    }
  };
  return (
    <form
      className="editor"
      onSubmit={(e) => {
        e.preventDefault();
        void save("save");
      }}
    >
      <div>
        <label>
          <input
            type="checkbox"
            checked={r.enabled}
            onChange={(e) => set({ ...r, enabled: e.target.checked })}
          />{" "}
          Enabled
        </label>
        <button className="white" disabled={busy}>
          Save
        </button>
      </div>
      <label>
        Name
        <input
          required
          maxLength={80}
          value={r.name}
          placeholder="Morning brief"
          onChange={(e) => set({ ...r, name: e.target.value })}
        />
      </label>
      <label>
        What should I do?
        <textarea
          required
          rows={5}
          maxLength={4000}
          readOnly={!!r.helpers || r.mail_digest}
          value={r.prompt}
          placeholder="Summarize yesterday’s conversation."
          onChange={(e) => set({ ...r, prompt: e.target.value })}
        />
      </label>
      {r.mail_digest && (
        <small>
          Signed Inbox previews only. Recreate this schedule to change its
          source.
        </small>
      )}
      {r.helpers && (
        <small>
          Shared with {r.helpers.join(", ")}. To change the assignment, cancel
          and request a new routine.
        </small>
      )}
      {!item && (
        <label>
          Start
          <select
            value={r.on_event ?? ""}
            onChange={(e) => {
              const kind = e.target.value as Kind | "";
              set({
                ...r,
                on_event: kind || null,
                event_binding: sources.find((s) => s.kind === kind)?.binding,
                condition: null,
                fallback: false,
                fallback_prompt: null,
                wall: kind ? new Date().toISOString().slice(0, 16) : "",
                daily: false,
                days: null,
                minutes: null,
                changes_only: false,
                until_day: null,
                local_model: null,
                exceptions: [],
              });
            }}
          >
            <option value="">On a schedule</option>
            {sources.map((s) => (
              <option key={s.kind} value={s.kind}>
                {s.kind === "mail"
                  ? "Forwarded mail · " + s.sender
                  : "Signed webhook"}
              </option>
            ))}
          </select>
          {!sources.length && (
            <small>
              Set up signed mail or webhooks in Inbox to start on arrival.
            </small>
          )}
        </label>
      )}
      {r.on_event ? (
        <EventFields r={r} set={set} />
      ) : (
        <>
          {!item && (
            <div className="run-presets">
              {[
                ["In an hour", false],
                ["Tomorrow at 9", false],
                ["Daily at 8", true],
              ].map(([label, daily], i) => (
                <button
                  type="button"
                  key={String(label)}
                  onClick={() => {
                    const instant = new Date(Date.now() + (i ? 0 : 3600000));
                    let date: Date;
                    try {
                      date = new Date(wallNow(instant, r.zone));
                    } catch {
                      fail("Check the time zone in Run options.");
                      return;
                    }
                    if (i) {
                      if (i === 1 || date.getUTCHours() >= 8)
                        date.setUTCDate(date.getUTCDate() + 1);
                      date.setUTCHours(i === 1 ? 9 : 8, 0, 0, 0);
                    }
                    fail("");
                    set({
                      ...r,
                      wall: date.toISOString().slice(0, 16),
                      daily: !!daily,
                      days: null,
                      minutes: null,
                      until_day: daily ? r.until_day : null,
                      changes_only: daily ? r.changes_only : false,
                    });
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <label>
            Repeat
            <select
              value={r.minutes ? "interval" : r.daily ? "daily" : "once"}
              onChange={(e) =>
                set({
                  ...r,
                  exceptions: [],
                  changes_only: false,
                  days: null,
                  minutes: e.target.value === "interval" ? 60 : null,
                  daily: e.target.value !== "once",
                  until_day: e.target.value === "once" ? null : r.until_day,
                })
              }
            >
              <option value="once">Once</option>
              <option value="daily">
                {r.days?.length ? "Selected days" : "Every day"}
              </option>
              <option value="interval">Interval</option>
            </select>
          </label>
          <label>
            Next run
            <input
              required
              type="datetime-local"
              value={r.wall}
              onChange={(e) => set({ ...r, wall: e.target.value })}
            />
          </label>
          <small>
            {r.zone} · Runs in this chat with the bot’s current settings. Missed
            runs catch up once when online.
          </small>
          <details>
            <summary>Run options</summary>
            {r.minutes != null && (
              <label>
                Interval in minutes
                <input
                  type="number"
                  min={1}
                  max={10080}
                  required
                  value={r.minutes || ""}
                  onChange={(e) =>
                    set({ ...r, minutes: Number(e.target.value) })
                  }
                />
              </label>
            )}
            {r.daily && (
              <label>
                Through (optional)
                <input
                  type="date"
                  min={r.wall.slice(0, 10)}
                  value={r.until_day ?? ""}
                  onChange={(e) =>
                    set({ ...r, until_day: e.target.value || null })
                  }
                />
              </label>
            )}
            <label>
              Time zone
              <input
                required
                value={r.zone}
                onChange={(e) => set({ ...r, zone: e.target.value })}
                placeholder="America/New_York"
              />
            </label>
            <label hidden={!models.length}>
              Model
              <select
                value={r.local_model ?? ""}
                onChange={(e) =>
                  set({ ...r, local_model: e.target.value || null })
                }
              >
                <option value="">What this bot uses</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            {r.daily && (
              <label>
                <input
                  type="checkbox"
                  checked={!!r.changes_only}
                  onChange={(e) =>
                    set({ ...r, changes_only: e.target.checked })
                  }
                />
                Only when there are new completed messages in this chat
              </label>
            )}
            <small>
              Checks exclude side chats, group messages and routine replies. No
              external accounts are checked.
            </small>
            {r.quiet && <small>Last check · {plain(r.quiet)}</small>}
          </details>
          {r.daily && !r.revision && (
            <small>Save this routine to add skip dates.</small>
          )}
          {r.daily && r.revision && (
            <details>
              <summary>Skip dates ({r.exceptions?.length ?? 0})</summary>
              {(r.exceptions ?? []).map((day) => (
                <button
                  type="button"
                  key={day}
                  onClick={() =>
                    set({
                      ...r,
                      exceptions: r.exceptions?.filter((d) => d !== day),
                    })
                  }
                >
                  Include {day} again
                </button>
              ))}
              <label>
                Skip a later date
                <input
                  type="date"
                  disabled={(r.exceptions?.length ?? 0) >= 32}
                  value=""
                  onChange={(e) => {
                    const day = e.target.value;
                    if (day > r.wall.slice(0, 10))
                      set({
                        ...r,
                        exceptions: [
                          ...new Set([...(r.exceptions ?? []), day]),
                        ].sort(),
                      });
                  }}
                />
              </label>
              <small>
                To skip the next run, ask in chat. When clocks jump ahead,
                missing times run at the first valid minute. Repeated times run
                once at the later instant.
              </small>
            </details>
          )}
          {item && (
            <details>
              <summary>Calendar link{r.published ? " · Active" : ""}</summary>
              <small>
                Anyone with the link and access to this host can see the saved
                routine’s upcoming times for 32 days. No names or prompts.
                Changes here apply immediately. Revoking stops future reads.
                Calendar apps may keep copies.
              </small>
              {calendarLink && (
                <input
                  aria-label="Private calendar link"
                  readOnly
                  value={calendarLink}
                  onFocus={(e) => e.target.select()}
                />
              )}
              <button type="button" disabled={busy} onClick={() => share(true)}>
                {r.published ? "Replace link" : "Create calendar link"}
              </button>
              {r.published && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => share(false)}
                >
                  Revoke link
                </button>
              )}
            </details>
          )}
        </>
      )}
      {r.last_status && (
        <small>
          Last run · {states[r.last_status] ?? r.last_status}
          {r.late ? " · Caught up late" : ""}
        </small>
      )}
      {error && <p role="alert">{error}</p>}
      {item && (
        <button
          style={{ marginTop: 20 }}
          disabled={busy}
          type="button"
          onClick={() => (confirm ? void save("delete") : ask(true))}
        >
          {confirm ? "Confirm removal" : "Delete routine"}
        </button>
      )}
    </form>
  );
}
import { PairedDevices } from "./computer-devices.tsx";
export function Devices({ bot }: { bot: string }) {
  return <PairedDevices key={bot} api={(body) => api(bot, body)} />;
}
type Feed = {
  review?: { id: string; ticket: number; body: string };
  name: string;
  generation: number;
  identityRevision: number;
  turns: { id: string; prompt: string; reply: string; status: string }[];
};
export function Companion() {
  if (
    location.protocol === "https:" &&
    location.search === "?owner=1" &&
    !sessionStorage.paired
  )
    return <RemoteLogin />;
  return <PairedChat />;
}
function PairedChat() {
  const [token, set] = useState(sessionStorage.paired || ""),
    [text, type] = useState(""),
    [feed, show] = useState<Feed>(),
    [offline, connection] = useState(false),
    [issue, fail] = useState(""),
    [busy, lock] = useState(false);
  const path = "/companion?conversation=" + sessionStorage.bot;
  const [pending, queue] = useState<PendingMessage | undefined>(() =>
    sessionStorage.paired && sessionStorage.outbox
      ? JSON.parse(sessionStorage.outbox)
      : undefined,
  );
  const sending = useRef(false);
  function stage(item?: PendingMessage) {
    if (item) sessionStorage.outbox = JSON.stringify(item);
    else sessionStorage.removeItem("outbox");
    queue(item);
  }
  async function flush(item: PendingMessage, data: Feed) {
    if (sending.current || sessionStorage.paired !== token) return;
    const state = delivery(item, data);
    if (state === "conflict") {
      fail(
        "The bot changed or the message expired. Review it before sending again.",
      );
      return;
    }
    sending.current = true;
    try {
      if (state !== "sent") await call(path, item, token);
      if (
        sessionStorage.paired === token &&
        JSON.parse(sessionStorage.outbox || "null")?.id === item.id
      ) {
        stage();
        fail("");
      }
    } catch {
      fail("Waiting for the bot to reconnect or finish its current reply.");
    } finally {
      sending.current = false;
    }
  }
  useEffect(() => {
    if (!token) return;
    let active = true;
    const poll = async () => {
      try {
        const result = await call(path, {}, token);
        if (active) {
          show(result);
          connection(false);
          if (sessionStorage.outbox)
            void flush(JSON.parse(sessionStorage.outbox), result);
        }
      } catch (e) {
        if (active) {
          if (String(e).includes("Pair again")) {
            stage();
            sessionStorage.removeItem("paired");
            set("");
            show(undefined);
            type("");
            fail(
              "Access expired or was revoked. Pair again with a fresh code.",
            );
          } else connection(true);
        }
      }
    };
    void poll();
    const resume = () => {
      if (!document.hidden) void poll();
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    const timer = setInterval(poll, 2000);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      clearInterval(timer);
    };
  }, [token]);
  async function send() {
    lock(true);
    try {
      if (!token) {
        if (text.trim().startsWith("owner-")) {
          const result = await call("/owner-login", {}, text.trim());
          if (!/^[a-f0-9]{64}$/.test(result.owner))
            throw Error("Invalid owner session.");
          sessionStorage.workspace = result.owner;
          sessionStorage.webOwner = "1";
          location.reload();
          return;
        }
        const result = await call("/pair", {}, text.trim());
        sessionStorage.bot = result.conversation;
        sessionStorage.paired = result.token;
        set(result.token);
      } else if (feed) {
        if (pending || !text.trim() || text.trim().startsWith("/"))
          return fail("Use a plain message and wait for the pending reply.");
        const item = {
          id: crypto.randomUUID(),
          text: text.trim(),
          generation: feed.generation,
          identityRevision: feed.identityRevision,
          created: Date.now(),
        };
        stage(item);
        type("");
        fail("");
        if (!offline) await flush(item, feed);
        return;
      }
      type("");
      fail("");
    } catch (e) {
      fail(String(e));
    } finally {
      lock(false);
    }
  }
  return (
    <section className={token ? "companion" : "companion pairing"}>
      {token && offline && <small>Reconnecting…</small>}
      {pending && (
        <div>
          <small>Waiting to send · {pending.text}</small>
          <button
            disabled={busy}
            onClick={() => {
              type(pending.text);
              stage();
              fail(
                "Check recent messages before resending. A request already in flight may arrive.",
              );
            }}
          >
            Return to draft
          </button>
        </div>
      )}
      {!token && (
        <div className="pair-mark" aria-hidden="true">
          A
        </div>
      )}
      <h2>{token ? feed?.name || "Connecting…" : "Connect to Posse"}</h2>
      {!token && (
        <>
          <p>Enter a one-time code to open your workspace or a shared chat.</p>
          {location.port === "4319" && (
            <details open>
              <summary>My server</summary>
              <p>
                Run <code>./posse login</code> in your server’s Posse folder.
                The code grants full access for 24 hours. Enter it within five
                minutes.
              </p>
            </details>
          )}
          <details open={location.port !== "4319"}>
            <summary>Pair one bot</summary>
            <p>
              On your main device, open Bot settings → Paired devices → Create
              pairing code. This only connects the selected chat.
            </p>
          </details>
        </>
      )}
      {feed?.turns.map((t) => (
        <article key={t.id}>
          <b>{t.prompt}</b>
          <p>{t.reply || t.status}</p>
        </article>
      ))}
      {feed?.review && (
        <article>
          <b>Save Reply-{feed.review.ticket}.txt to Library?</b>
          <pre style={{ whiteSpace: "pre-wrap" }}>{feed.review.body}</pre>
          {(["denyFile", "approveFile"] as const).map((op) => (
            <button
              key={op}
              disabled={busy || offline}
              onClick={async () => {
                const r = feed.review!;
                lock(true);
                try {
                  await call(path, { op, id: r.id, ticket: r.ticket }, token);
                  show(await call(path, {}, token));
                  fail("");
                } catch {
                  fail("Refresh to check this decision before trying again.");
                } finally {
                  lock(false);
                }
              }}
            >
              {op === "denyFile" ? "Deny" : "Save once"}
            </button>
          ))}
        </article>
      )}
      <form
        className="editor"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <input
          autoComplete="off"
          type={token ? "text" : "password"}
          disabled={!!pending || busy}
          aria-label={token ? "Message " + feed?.name : "Pairing code"}
          placeholder={token ? "Message " + feed?.name : "Pairing code"}
          value={text}
          onChange={(e) => type(e.target.value)}
          required
          maxLength={4000}
        />
        <button
          className="white"
          disabled={!!pending || busy || (!!token && !feed)}
        >
          {token ? "Send" : "Pair"}
        </button>
      </form>
      {issue && <p role="alert">{issue}</p>}
      {token && (
        <button
          onClick={() => {
            stage();
            sessionStorage.removeItem("paired");
            location.reload();
          }}
        >
          Leave this chat
        </button>
      )}
    </section>
  );
}
