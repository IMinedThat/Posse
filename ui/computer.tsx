import { Rehearsal, type Trial } from "./rehearsal.tsx";
import { Region } from "./region.tsx";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { Globe, FileText, Monitor, Users, FolderOpen } from "lucide-react";

type State = {
  generation: string;
  mode: "view" | "paused" | "busy" | "manual";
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
  paused: "Paused · Reclaim control to resume",
  busy: "Another window has control",
  manual: "You’re in control",
};
export function Computer({
  trial,
  attach,
  observe,
  discard,
  finish,
  startShared,
  conversation,
  reply,
  remaining,
  addToChat,
}: {
  trial?: Trial;
  observe?: (step: string) => void;
  attach: (file: File) => void;
  discard?: () => void;
  finish?: () => void;
  startShared: boolean;
  conversation: string;
  reply?: string;
  remaining: number;
  addToChat: (value: string) => void;
}) {
  const [tabs, showTabs] = useState<{ id: string; name: string }[]>(),
    [selection, preview] = useState("");
  const [frozen, freeze] = useState("");
  const [recording, record] = useState(false);
  const [first, capture] = useState<Request>(),
    [check, checked] = useState("");
  const recordingRef = useRef(false);
  const report = useRef(observe);
  report.current = observe;
  function toggle(value: boolean) {
    recordingRef.current = value;
    record(value);
  }
  const [mobileText, enter] = useState("");
  const [remote, switchHost] = useState(false),
    [available, offer] = useState(false);
  useEffect(() => {
    if (observe || trial) return;
    let active = true;
    void fetch("/computer?conversation=" + conversation, {
      method: "POST",
      headers: { authorization: "Bearer " + sessionStorage.workspace },
      body: JSON.stringify({ op: "targets" }),
    })
      .then((r) => r.json())
      .then((r) => {
        if (active && r.remote) offer(true);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [conversation, observe, trial]);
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
  const target = useRef<HTMLImageElement>(null);
  const session = useRef<{
    send: (op: string, fields?: Request) => Promise<State | undefined>;
  }>(null);
  useEffect(() => {
    let active = true,
      generation = "",
      token = "",
      timer = 0;
    let queue = Promise.resolve();
    render(undefined);
    show("");
    fail("");
    list(undefined);
    read("");
    note("");
    handBack(false);
    wait(false);
    let held = false;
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
    const leave = () => {
      if (token) {
        void request("leave", {}, true).catch(() => {});
        token = "";
      }
    };
    function send(op: string, fields: Request = {}) {
      const expected = generation;
      const task = queue.then(async () => {
        if (!active || (expected !== generation && op !== "frame")) return;
        try {
          const teaching = op === "input" && recordingRef.current && !shared;
          const next = await request(
            op,
            teaching ? { ...fields, teaching } : fields,
          );
          generation = next.generation;
          if (op === "take") {
            token = String(next.value);
            next.mode = "manual";
          }
          if (!active) {
            leave();
            return;
          }
          if (next.mode !== "manual") {
            token = "";
            freeze("");
            showTabs(undefined);
            preview("");
            if (recordingRef.current) toggle(false);
          }
          if (teaching && recordingRef.current && next.mode === "manual") {
            if (next.value === "pause" || fields.kind === "text") {
              toggle(false);
              checked("Recording paused for privacy.");
            } else if (
              fields.kind === "click" &&
              [1, 3].includes(Number(fields.button))
            ) {
              const named =
                typeof next.value === "string" && next.value !== "position";
              const name = named ? String(next.value) : "";
              capture((previous) => previous ?? { ...fields, expected: name });
              report.current?.(
                (fields.button === 3 ? "Right-click" : "Click") +
                  (name
                    ? " " + name
                    : " at " +
                      fields.x +
                      ", " +
                      fields.y +
                      " — describe the target"),
              );
            } else if (
              fields.kind === "key" &&
              (fields.key === "Tab" ||
                Object.values(keys).includes(String(fields.key)))
            )
              report.current?.("Press " + fields.key);
          }
          if (op === "frame") show("data:image/jpeg;base64," + next.value);
          if (op !== "frame") fail("");
          held = next.mode === "manual";
          render({ mode: next.mode, generation, task: next.task });
          return next;
        } catch (e) {
          if (active) {
            fail(e instanceof Error ? e.message : "Reconnect to the desktop.");
            if (op === "frame") {
              if (held)
                fail(
                  "The computer disconnected while you had control. Reconnect to check who has it now.",
                );
              held = false;
              toggle(false);
              show("");
              render(undefined);
              leave();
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
        if (!result) return;
      }
      if (active) timer = window.setTimeout(poll, 230);
    }
    if (shared)
      void send("claim").then((r) => {
        if (r) void poll();
      });
    else void poll();
    const visibility = () => {
      if (document.hidden) {
        freeze("");
        preview("");
        toggle(false);
        leave();
        enter("");
      } else if (active) {
        void send("frame");
      }
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", leave);
    return () => {
      active = false;
      clearTimeout(timer);
      leave();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", leave);
    };
  }, [conversation, shared, retry, remote]);
  const manual = state?.mode === "manual",
    view = state?.mode === "view";
  async function act(op: string, fields: Request = {}) {
    if (busy) return;
    wait(true);
    note("");
    handBack(false);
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
  function pointer(e: MouseEvent<HTMLImageElement>, button: number) {
    e.preventDefault();
    if (!manual) return;
    e.currentTarget.focus();
    const box = e.currentTarget.getBoundingClientRect();
    void session.current?.send("input", {
      kind: "click",
      button,
      x: Math.floor(((e.clientX - box.left) * 1024) / box.width),
      y: Math.floor(((e.clientY - box.top) * 680) / box.height),
    });
  }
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
      void session.current?.send("input", { kind: "text", text: e.key });
      return;
    }
    const key =
      keys[e.key] ?? (/^[a-z0-9]$/i.test(e.key) ? e.key.toLowerCase() : "");
    if (key)
      void session.current?.send("input", {
        kind: "key",
        key:
          (e.metaKey || e.ctrlKey ? "ctrl+" : "") +
          (e.altKey ? "alt+" : "") +
          (e.shiftKey ? "shift+" : "") +
          key,
      });
  }
  if (trial)
    return (
      <Rehearsal
        trial={trial}
        frame={frame}
        manual={manual}
        claim={() => void act("take")}
        inspect={async (x, y) =>
          (
            await session.current?.send("checkStep", {
              kind: "click",
              button: 1,
              x,
              y,
            })
          )?.value
        }
        error={error}
        key={state?.generation}
      />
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
              : "Private profile"}{" "}
          ·{" "}
          {state
            ? (returned && view ? "Control returned · " : "") +
              labels[state.mode]
            : error
              ? "Disconnected"
              : "Starting Linux…"}
        </small>
        {available && !shared && !observe && !trial && (
          <button
            disabled={
              busy || !!state?.task || (!!state && state.mode !== "view")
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
              toggle(false);
              capture(undefined);
              checked("");
              switchHost(!remote);
            }}
          >
            {remote ? "This Mac" : "Remote computer"}
          </button>
        )}
        {state &&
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
      {observe && (
        <div className="desk-tools">
          <small>
            {recording
              ? "Recording navigation"
              : manual
                ? "Recording paused"
                : "Take control to demonstrate"}
          </small>
          <button
            disabled={!manual || shared}
            onClick={() => toggle(!recording)}
          >
            {recording ? "Pause recording" : "Record steps"}
          </button>
          {manual && first && !recording && (
            <button
              disabled={busy}
              onClick={async () => {
                const result = await session.current?.send("checkStep", first);
                checked(
                  !result || result.value === "pause"
                    ? "Cannot verify this screen."
                    : !first.expected
                      ? "The first target has no recognized label. Review it manually."
                      : result.value === first.expected
                        ? "First target matches. Nothing was clicked."
                        : "The first target changed. Record it again.",
                );
              }}
            >
              Check first target
            </button>
          )}
          {check && <small role="status">{check}</small>}
          <button onClick={discard}>Discard recording</button>
          <button onClick={finish}>Finish</button>
        </div>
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
      ) : frame ? (
        <img
          ref={target}
          alt="Live Linux desktop"
          className={manual ? "manual" : ""}
          src={frame}
          draggable={false}
          tabIndex={manual ? 0 : -1}
          onClick={(e) => pointer(e, 1)}
          onContextMenu={(e) => pointer(e, 3)}
          onWheel={(e) => {
            if (manual && document.activeElement === target.current)
              pointer(e, e.deltaY > 0 ? 5 : 4);
          }}
          onKeyDown={keyboard}
        />
      ) : (
        <div className="waiting">
          <Monitor />
          {error ? "Screen unavailable" : "Connecting to your computer…"}
        </div>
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
          {!shared && !observe && (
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
      {manual && (
        <form
          className="desk-tools touch-entry"
          onSubmit={(e) => {
            e.preventDefault();
            if (!mobileText) return;
            void act("input", { kind: "text", text: mobileText });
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
            onClick={() => void act("input", { kind: "key", key: "Return" })}
          >
            Enter
          </button>
        </form>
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
