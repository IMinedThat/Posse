import { ComputerCare } from "./computer-care.tsx";
import { Rehearsal, type Trial } from "./rehearsal.tsx";
import { Region } from "./region.tsx";
import {
  condition,
  Demonstration,
  useSlow,
  type Held,
  type Lesson,
} from "./teach-computer.tsx";
import { scrolls, seen, type Input } from "./demonstration.ts";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { Globe, FileText, Monitor, Users, FolderOpen } from "lucide-react";

export type State = {
  generation: string;
  detail?: string;
  mode: "off" | "care" | "view" | "paused" | "busy" | "manual";
  value?: unknown;
  task?: { id: string; detail: string };
};
type Request = Record<string, unknown>;
const keys: Record<string, string> = {
  Enter: "Return",
  Backspace: "BackSpace",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  ArrowUp: "Up",
  ArrowDown: "Down",
  PageUp: "Page_Up",
  PageDown: "Page_Down",
  Delete: "Delete",
  Home: "Home",
  End: "End",
};
const labels = {
  view: "View only",
  off: "Desktop off",
  care: "Maintenance",
  paused: "Paused · Reclaim control to resume",
  busy: "Another window has control",
  manual: "You’re in control",
};
export function Computer({
  trial,
  lesson,
  attach,
  startShared,
  startRemote = false,
  conversation,
  reply,
  remaining,
  addToChat,
}: {
  trial?: Trial;
  lesson?: Lesson;
  attach: (file: File) => void;
  startShared: boolean;
  // The only computer there is, when this one has none.
  startRemote?: boolean;
  conversation: string;
  reply?: string;
  remaining: number;
  addToChat: (value: string) => void;
}) {
  const [tabs, showTabs] = useState<{ id: string; name: string }[]>(),
    [selection, preview] = useState("");
  const [frozen, freeze] = useState("");
  // A demonstration is noted only between Start and Pause. Every input keeps
  // the number of the stretch it was made in, so what happens during a pause
  // is never noted, however late the computer answers.
  const [recording, record] = useState(false);
  const [held, hold] = useState<Held>();
  const stretch = useRef({ now: 0, last: 0, void: 0, typing: 0, clicked: 0 });
  const lessonRef = useRef(lesson);
  lessonRef.current = lesson;
  function toggle(value: boolean, why?: typeof held) {
    const s = stretch.current;
    if (value) s.now = ++s.last;
    else {
      // What was still on its way is dropped, unless the person just paused.
      if (why) s.void = s.last;
      s.now = 0;
    }
    record(value);
    hold(why);
  }
  // Lessons and dry runs borrow the computer, and give it back if the bot had it.
  const borrowed = useRef<State["mode"]>(undefined);
  const guided = useRef(false);
  guided.current = !!(lesson || trial);
  const [mobileText, enter] = useState("");
  const [maintenance, support] = useState(false);
  const [remote, switchHost] = useState(startRemote),
    [available, offer] = useState(false);
  useEffect(() => {
    if (lesson || trial) return;
    let active = true;
    void fetch("/computer?conversation=" + conversation, {
      method: "POST",
      headers: { authorization: "Bearer " + sessionStorage.workspace },
      body: JSON.stringify({ op: "targets" }),
    })
      .then((r) => r.json())
      .then((r) => {
        if (active) {
          offer(!!r.remote);
          support(!!r.maintenance);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [conversation, !!lesson, !!trial]);
  const [shared, select] = useState(startShared);
  const [state, render] = useState<State>();
  const [frame, show] = useState("");
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [files, list] = useState<string[]>();
  const [file, read] = useState("");
  const [text, edit] = useState("");
  const [status, note] = useState("");
  // Only set once the controller confirms the handback.
  const [returned, handBack] = useState(false);
  const release = useRef<HTMLButtonElement>(null);
  const [retry, reload] = useState(0);
  // A lesson or a dry run looks for a lost computer by itself, a few times.
  // It comes back paused, so nothing is recorded or pressed by that.
  const [retrying, look] = useState(false);
  const lost = useRef({ tries: 0, since: 0 });
  const target = useRef<HTMLImageElement>(null);
  const session = useRef<{
    send: (
      op: string,
      fields?: Request,
      during?: number,
    ) => Promise<State | undefined>;
  }>(null);
  useEffect(() => {
    let active = true,
      generation = "",
      token = "",
      timer = 0,
      stopped = false;
    let queue = Promise.resolve();
    render(undefined);
    show("");
    fail("");
    list(undefined);
    read("");
    note("");
    handBack(false);
    wait(false);
    let holding = false;
    const request = async (
      op: string,
      fields: Request = {},
      keepalive = false,
    ) => {
      const response = await fetch("/computer?conversation=" + conversation, {
        method: "POST",
        headers: {
          authorization: "Bearer " + sessionStorage.getItem("workspace"),
        },
        body: JSON.stringify({
          op,
          generation,
          token,
          shared,
          ...fields,
          remote,
        }),
        keepalive,
      });
      const result = await response.json();
      if (!response.ok)
        throw Error(result.error || "Reconnect to the desktop.");
      return result as State;
    };
    const leave = (op = "leave") => {
      if (token) {
        void request(op, {}, true).catch(() => {});
        token = "";
      }
    };
    function send(op: string, fields: Request = {}, during = 0) {
      const expected = generation;
      const task = queue.then(async () => {
        if (
          (!token && ["input", "resume", "checkStep"].includes(op)) ||
          (document.hidden && ["take", "input"].includes(op))
        )
          return;
        if (!active || (expected !== generation && op !== "frame")) return;
        try {
          const s = stretch.current;
          // Only the page needs to know that two clicks were one.
          const { double, ...body } = fields as Request & Partial<Input>;
          const noting = () => !!during && during !== s.void && !shared;
          // Scrolling, and typing that goes on, need no second look.
          const teaching =
            noting() &&
            !scrolls(fields as Input) &&
            // It has to follow the first click quickly, at the same place.
            !double &&
            !(fields.kind === "text" && s.typing === during);
          const next = await request(
            op,
            teaching ? { ...body, teaching } : body,
          );
          generation = next.generation;
          if (op === "take") {
            token = String(next.value);
            next.mode = "manual";
          }
          if (!active || (document.hidden && op !== "claim")) {
            leave();
            return;
          }
          if (next.mode !== "manual") {
            token = "";
            freeze("");
            showTabs(undefined);
            preview("");
            if (s.now) toggle(false, "away");
          }
          if (noting() && next.mode === "manual") {
            const step = seen(fields as Input, next.value);
            const first = s.clicked === during;
            s.clicked = 0;
            if (step === "pause") toggle(false, "private");
            else if (
              step &&
              (double ? first : teaching || step.kind === "repeat")
            ) {
              if (
                fields.kind === "click" &&
                !double &&
                !scrolls(fields as Input)
              )
                s.clicked = during;
              if (step.kind === "typed") s.typing = during;
              else if (!scrolls(fields as Input)) s.typing = 0;
              if (!lessonRef.current?.note(step)) toggle(false, "full");
            }
          }
          if (next.mode === "off" || next.mode === "care" || op === "restart") {
            show("");
            enter("");
            list(undefined);
            read("");
            edit("");
            note("");
            handBack(false);
          } else if (op === "frame")
            show("data:image/jpeg;base64," + next.value);
          if (op === "frame") {
            lost.current.since ||= Date.now();
            look(false);
          } else fail("");
          holding = next.mode === "manual";
          render({
            mode: next.mode,
            generation,
            task: next.task,
            detail: next.detail,
          });
          return next;
        } catch (e) {
          stretch.current.clicked = 0;
          if (active) {
            fail(e instanceof Error ? e.message : "Reconnect to the desktop.");
            if (op === "frame") {
              if (holding)
                fail(
                  "The computer disconnected while you had control. Reconnect to check who has it now.",
                );
              holding = false;
              if (stretch.current.now) toggle(false, "away");
              show("");
              render(undefined);
              leave();
              const again = lost.current;
              // One that stayed for a while gets every try again.
              if (again.since && Date.now() - again.since > 10000)
                again.tries = 0;
              again.since = 0;
              const wait = [1500, 4000, 8000][again.tries++];
              const trying = guided.current && !document.hidden && !!wait;
              look(trying);
              if (trying)
                timer = window.setTimeout(() => reload((v) => v + 1), wait);
            }
          }
        }
      });
      queue = task.then(() => {});
      return task;
    }
    session.current = { send };
    async function poll() {
      if (!active) return;
      if (!document.hidden || !generation) {
        const result = await send("frame");
        if (!result && !document.hidden) {
          stopped = true;
          return;
        }
      }
      if (active) timer = window.setTimeout(poll, 230);
    }
    if (shared)
      void send("claim").then((r) => {
        if (r) void poll();
        else stopped = true;
      });
    else void poll();
    const visibility = () => {
      if (document.hidden) {
        show("");
        render(undefined);
        showTabs(undefined);
        freeze("");
        preview("");
        if (stretch.current.now) toggle(false, "hidden");
        leave();
        enter("");
      } else if (stopped) {
        // Nobody asks for its picture any more, so one answer would leave a
        // screen that stands still and looks live. This starts over.
        clearTimeout(timer);
        lost.current.tries = 0;
        look(false);
        reload((v) => v + 1);
      } else if (active) {
        void send("frame");
      }
    };
    document.addEventListener("visibilitychange", visibility);
    const gone = () => leave();
    window.addEventListener("pagehide", gone);
    return () => {
      active = false;
      clearTimeout(timer);
      leave(guided.current && borrowed.current === "view" ? "resume" : "leave");
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", gone);
    };
  }, [conversation, shared, retry, remote]);
  const manual = state?.mode === "manual",
    view = state?.mode === "view";
  async function act(op: string, fields: Request = {}) {
    if (busy) return;
    wait(true);
    note("");
    handBack(false);
    if (op === "take") borrowed.current ??= state?.mode;
    const current = session.current;
    const result = await current?.send(op, fields);
    if (current !== session.current) return;
    wait(false);
    if (!result) return;
    if (op === "take")
      requestAnimationFrame(() =>
        target.current?.focus({ preventScroll: true }),
      );
    if (op === "resume" && result.mode === "view") handBack(true);
    if (op === "release") select(false);
    if (op === "tabs") showTabs(result.value as { id: string; name: string }[]);
    if (op === "activate") {
      showTabs(undefined);
      preview("");
    }
    if (op === "selection") {
      preview(String(result.value ?? ""));
      if (!result.value)
        note("Select page text outside a form in the active browser tab.");
    }
    if (op === "list") list(result.value as string[]);
    if (op === "read") read(String(result.value));
    if (op === "publish") {
      note("Shared as " + result.value);
      list(undefined);
    }
    if (op === "draft")
      note(
        "Sent to a new " +
          (fields.app === "chromium" ? "browser tab" : "editor tab"),
      );
    return result;
  }
  async function stopTask() {
    if (!state?.task || busy) return;
    wait(true);
    try {
      const response = await fetch("/cancelled?conversation=" + conversation, {
        method: "POST",
        headers: { authorization: "Bearer " + sessionStorage.workspace },
        body: JSON.stringify({ id: state.task.id }),
      });
      if (!response.ok) throw Error();
      await session.current?.send("frame");
    } catch {
      fail("Check the task in chat before retrying.");
    } finally {
      wait(false);
    }
  }
  // Where the last click of a lesson went, so it shows before the step does.
  const [spot, mark] = useState<{ x: number; y: number; n: number }>();
  function place(e: { clientX: number; clientY: number }, on: Element) {
    const box = on.getBoundingClientRect();
    return {
      x: Math.floor(((e.clientX - box.left) * 1024) / box.width),
      y: Math.floor(((e.clientY - box.top) * 680) / box.height),
    };
  }
  function pointer(e: MouseEvent<HTMLImageElement>, button: number) {
    e.preventDefault();
    if (!manual) return;
    e.currentTarget.focus();
    const at = place(e, e.currentTarget);
    if (lesson) mark((last) => ({ ...at, n: (last?.n ?? 0) + 1 }));
    void input({
      kind: "click",
      button,
      ...at,
      ...(button === 1 && e.detail === 2 && { double: true }),
    });
  }
  // A trackpad reports dozens of small turns. Each one sent would keep the
  // next click waiting, so they add up while one is on its way.
  const wheel = useRef({ by: 0, going: false });
  const turn = useRef<(e: WheelEvent) => void>(undefined);
  turn.current = async (e) => {
    if (!manual || document.activeElement !== target.current) return;
    e.preventDefault();
    const w = wheel.current;
    const lines = e.deltaMode ? e.deltaY * 40 : e.deltaY;
    w.by = Math.max(-360, Math.min(360, w.by + lines));
    if (w.going) return;
    w.going = true;
    const at = place(e, target.current!);
    while (Math.abs(w.by) >= 30) {
      const down = w.by > 0;
      w.by = down ? Math.max(0, w.by - 120) : Math.min(0, w.by + 120);
      if (!(await input({ kind: "click", button: down ? 5 : 4, ...at })))
        w.by = 0;
    }
    w.going = false;
  };
  // React's own wheel events can't keep the page behind from scrolling along.
  const watch = useRef((img: HTMLImageElement | null) => {
    target.current = img;
    if (!img) return;
    const listen = (e: WheelEvent) => void turn.current?.(e);
    img.addEventListener("wheel", listen, { passive: false });
    return () => {
      img.removeEventListener("wheel", listen);
      target.current = null;
    };
  }).current;
  const input = (fields: Input & { text?: string }) =>
    session.current?.send("input", fields, stretch.current.now);
  function keyboard(e: KeyboardEvent<HTMLImageElement>) {
    if (manual && e.key === "Escape") {
      // Leave the screen first. A second Escape closes the viewer.
      e.preventDefault();
      release.current?.focus();
      return;
    }
    if (!manual || e.key === "Tab" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (e.key.length === 1 && !(e.metaKey || e.ctrlKey || e.altKey)) {
      void input({ kind: "text", text: e.key });
      return;
    }
    const key =
      keys[e.key] ?? (/^[a-z0-9]$/i.test(e.key) ? e.key.toLowerCase() : "");
    if (key)
      void input({
        kind: "key",
        key:
          (e.metaKey || e.ctrlKey ? "ctrl+" : "") +
          (e.altKey ? "alt+" : "") +
          (e.shiftKey ? "shift+" : "") +
          key,
      });
  }
  const slow = useSlow(guided.current && !state && !error && !retrying);
  const trouble = condition(state?.mode, { error, retrying, slow });
  function reconnect() {
    lost.current.tries = 0;
    look(false);
    reload((v) => v + 1);
  }
  if (trial)
    return (
      <Rehearsal
        trial={trial}
        screen={{
          frame,
          manual,
          busy,
          task: state?.task?.detail,
          // Only a closer look needs the computer, and only then it is taken.
          claim:
            state && ["view", "paused"].includes(state.mode)
              ? () => void act("take")
              : undefined,
          trouble: trouble && (
            <div className="teach-trouble">
              <span role="status">{trouble} You can go on without it.</span>
              {state?.mode === "off" ? (
                <button disabled={busy} onClick={() => void act("state")}>
                  Start desktop
                </button>
              ) : (
                !state &&
                (error || retrying) && (
                  <button onClick={reconnect}>Reconnect</button>
                )
              )}
            </div>
          ),
          // A computer that never answers can't hold up the step.
          inspect: (x, y) =>
            Promise.race([
              session.current?.send("checkStep", {
                kind: "click",
                button: 1,
                x,
                y,
              }),
              new Promise<undefined>((late) => setTimeout(late, 6000)),
            ]).then((answer) => answer?.value),
        }}
      />
    );
  const screen = frame ? (
    <img
      ref={watch}
      alt="Live Linux desktop"
      className={manual ? "manual" : ""}
      src={frame}
      draggable={false}
      tabIndex={manual ? 0 : -1}
      onClick={(e) => pointer(e, 1)}
      onContextMenu={(e) => pointer(e, 3)}
      onKeyDown={keyboard}
    />
  ) : (
    <div className="waiting">
      <Monitor />
      {state?.mode === "off"
        ? "Desktop shut down"
        : state?.detail ||
          (error ? "Screen unavailable" : "Connecting to the computer…")}
    </div>
  );
  const typeHere = manual && (
    <form
      className="desk-tools touch-entry"
      onSubmit={(e) => {
        e.preventDefault();
        if (!mobileText) return;
        void input({ kind: "text", text: mobileText });
        enter("");
      }}
    >
      <input
        placeholder="Type on this screen"
        autoComplete="off"
        autoCorrect="off"
        maxLength={256}
        value={mobileText}
        onChange={(e) => enter(e.target.value)}
      />
      <button disabled={busy || !mobileText}>Type</button>
      <button
        type="button"
        disabled={busy}
        onClick={() => void input({ kind: "key", key: "Return" })}
      >
        Enter
      </button>
    </form>
  );
  const focusScreen = () =>
    requestAnimationFrame(() => target.current?.focus({ preventScroll: true }));
  if (lesson)
    return (
      <Demonstration
        lesson={lesson}
        mode={state?.mode}
        task={state?.task?.detail}
        recording={recording}
        returns={borrowed.current === "view"}
        held={held}
        busy={busy}
        error={error}
        first={release}
        retrying={retrying}
        reconnect={reconnect}
        power={() => void act("state")}
        start={async (app) => {
          if (app && !(await act("open", { app }))) return;
          if (!manual && (await act("take"))?.mode !== "manual") return;
          if (app)
            lesson.note({
              kind: "say",
              text:
                app === "chromium"
                  ? "Open the browser"
                  : "Open the text editor",
            });
          toggle(true);
          focusScreen();
        }}
        pause={() => toggle(false)}
        back={focusScreen}
        press={(key) => {
          void input({ kind: "key", key });
          focusScreen();
        }}
        // Everything done so far has arrived once this answers. A computer
        // that doesn't answer can't keep anybody here.
        end={async () => {
          toggle(false);
          if (manual)
            await Promise.race([
              act(borrowed.current === "view" ? "resume" : "leave"),
              new Promise((late) => setTimeout(late, 6000)),
            ]);
        }}
      >
        <div className="teach-screen">
          {screen}
          {spot && frame && manual && (
            <i
              key={spot.n}
              className="teach-spot"
              style={{
                left: (spot.x / 1024) * 100 + "%",
                top: (spot.y / 680) * 100 + "%",
              }}
            />
          )}
        </div>
        {typeHere}
      </Demonstration>
    );
  const quoted = " Shared note “" + file + "”";
  return (
    <div className="computer">
      <div className="desk-tools">
        <small
          role="status"
          className="desk-state"
          data-mode={state?.mode ?? (error ? "lost" : "starting")}
        >
          {remote
            ? "Remote computer"
            : shared
              ? "Shared login"
              : "Private profile · Linux sandbox"}{" "}
          ·{" "}
          {state
            ? (returned && view ? "Control returned · " : "") +
              (state.detail || labels[state.mode])
            : error
              ? "Disconnected"
              : "Starting Linux…"}
        </small>
        {available && !shared && (
          <button
            disabled={
              busy ||
              !!state?.task ||
              (!!state && !["off", "view"].includes(state.mode))
            }
            onClick={() => {
              render(undefined);
              show("");
              showTabs(undefined);
              freeze("");
              preview("");
              enter("");
              edit("");
              read("");
              list(undefined);
              switchHost(!remote);
            }}
          >
            {remote ? "Local Linux sandbox" : "Remote computer"}
          </button>
        )}
        {state?.mode === "off" && (
          <button disabled={busy} onClick={() => void act("state")}>
            Start desktop
          </button>
        )}
        {state &&
          state.mode !== "care" &&
          state.mode !== "off" &&
          (manual ? (
            <button
              disabled={busy}
              className="white"
              ref={release}
              onClick={() => void act("resume")}
            >
              Return control
            </button>
          ) : (
            <button
              className="white"
              disabled={busy || state.mode === "busy"}
              onClick={() => void act("take")}
            >
              {view ? "Take control" : "Reclaim control"}
            </button>
          ))}
      </div>
      {manual && (
        <div className="desk-tools">
          <button disabled={busy} onClick={() => void act("leave")}>
            Leave paused
          </button>
          <small>Return control lets the bot use this desktop again.</small>
        </div>
      )}
      {state?.task && view && (
        <small>Taking control stops the current task.</small>
      )}
      {state?.task && (
        <div className="desk-tools">
          <small role="status">{state.task.detail}</small>
          <button disabled={busy} onClick={() => void stopTask()}>
            Stop task
          </button>
        </div>
      )}
      {frozen && manual && !shared ? (
        <Region frame={frozen} cancel={() => freeze("")} attach={attach} />
      ) : (
        screen
      )}
      {error && (
        <div className="desk-tools">
          <small role="alert">{error}</small>
          <button onClick={() => reload((v) => v + 1)}>Reconnect</button>
          {shared && !state && (
            <button onClick={() => select(false)}>Private profile</button>
          )}
        </div>
      )}
      {manual && (
        <div className="desk-tools">
          <button
            onClick={() =>
              void act("input", { kind: "key", key: "Tab" }).then(() =>
                target.current?.focus(),
              )
            }
          >
            Tab
          </button>
          {!shared && (
            <>
              <button
                disabled={busy}
                onClick={() => (tabs ? showTabs(undefined) : void act("tabs"))}
              >
                Browser tabs
              </button>
              {tabs && (
                <select
                  aria-label="Switch browser tab"
                  value=""
                  onChange={(e) =>
                    void act("activate", { tab: e.target.value })
                  }
                >
                  <option disabled value="">
                    Choose tab
                  </option>
                  {tabs.map((tab, i) => (
                    <option key={tab.id} value={tab.id}>
                      {i + 1} · {tab.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                disabled={!frame || !!frozen}
                onClick={() => freeze(frame)}
              >
                Select region
              </button>
              <button disabled={busy} onClick={() => void act("selection")}>
                Preview selected text
              </button>
              {selection && (
                <>
                  <textarea
                    aria-label="Selected text"
                    value={selection}
                    onChange={(e) => preview(e.target.value)}
                  />
                  <button
                    disabled={selection.length + 6 > remaining}
                    onClick={() =>
                      addToChat(
                        "\n> " + selection.replaceAll("\n", "\n> ") + "\n\n",
                      )
                    }
                  >
                    Add to draft
                  </button>
                  <button onClick={() => preview("")}>Discard</button>
                </>
              )}
            </>
          )}
        </div>
      )}
      {manual && (
        <small>
          Click the screen to type and press Escape to leave it. Closing keeps
          this computer paused. Use test accounts only.
        </small>
      )}
      {typeHere}
      {!shared && !remote && state && (
        <ComputerCare
          key={conversation}
          bot={conversation}
          generation={state.generation}
          supported={maintenance}
          off={state.mode === "off"}
          locked={busy || !!state.task || (!view && state.mode !== "off")}
          power={async (op) => void (await act(op))}
        />
      )}
      {view && !state?.task && (
        <>
          <div className="desk-tools">
            <button
              disabled={busy}
              onClick={() => void act("open", { app: "chromium" })}
            >
              <Globe />
              Browser
            </button>
            <button
              disabled={busy}
              onClick={() => void act("open", { app: "mousepad" })}
            >
              <FileText />
              Editor
            </button>
            {!remote && (
              <button
                disabled={busy}
                onClick={() => {
                  if (shared) void act("release");
                  else select(true);
                }}
              >
                <Users />
                {shared ? "Release shared login" : "Use shared login"}
              </button>
            )}
            <button
              disabled={busy}
              onClick={() => {
                read("");
                if (files) list(undefined);
                else void act("list");
              }}
            >
              <FolderOpen />
              Shared files
            </button>
          </div>
          {shared ? (
            <small>
              One bot at a time. Release this login before switching bots. The
              next user can see this session.
            </small>
          ) : (
            <details>
              <summary>Send text to this computer</summary>
              <textarea
                aria-label="Computer text"
                placeholder="Type a note or use this bot’s latest reply"
                maxLength={1600}
                value={text}
                onChange={(e) => edit(e.target.value)}
              />
              <div className="desk-tools">
                {reply && (
                  <button onClick={() => edit(reply.slice(0, 1600))}>
                    Use latest reply
                  </button>
                )}
                <button
                  disabled={busy || !text.trim()}
                  onClick={() => void act("draft", { app: "mousepad", text })}
                >
                  Type in editor
                </button>
                <button
                  disabled={busy || !text.trim()}
                  onClick={() => void act("draft", { app: "chromium", text })}
                >
                  Type in browser
                </button>
                <button
                  disabled={busy || !text.trim()}
                  onClick={() => void act("publish", { text })}
                >
                  Share with both bots
                </button>
              </div>
              <small>
                Up to 1,600 characters. Save editor tabs before quitting. Shared
                files stay on Linux after clearing a chat.
              </small>
            </details>
          )}
          {files && (
            <div className="shared-files">
              {!files.length && <small>No shared files yet</small>}
              {files.map((name) => (
                <button key={name} onClick={() => void act("read", { name })}>
                  {name}
                </button>
              ))}
              {file && (
                <>
                  <pre>{file}</pre>
                  <button
                    disabled={quoted.length > remaining}
                    onClick={() => addToChat(quoted)}
                  >
                    Add to message
                  </button>
                  {quoted.length > remaining && (
                    <small>Not enough room in your draft.</small>
                  )}
                </>
              )}
            </div>
          )}
          {status && <small role="status">{status}</small>}
        </>
      )}
    </div>
  );
}
