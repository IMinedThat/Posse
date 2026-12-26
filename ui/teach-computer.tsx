import "./teach.css";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { MessageSquarePlus, Monitor, X } from "lucide-react";
import { api } from "./bots.tsx";
import { useEscape } from "./escape.ts";
import { safeTask } from "../controller/procedure-check.ts";
import {
  describe,
  explain,
  isNote,
  line,
  nameless,
  remove,
  restore,
  reword,
  unclear,
  type add,
  type Step,
} from "./demonstration.ts";
import { Path, Words } from "./teach-steps.tsx";
import type { State } from "./computer.tsx";

export type Lesson = {
  bot: string;
  // What the person is about to show, in their words.
  name: string;
  rename: (name: string) => void;
  // Whether this adds to steps that are there already.
  more: boolean;
  steps: Step[];
  // False once the task is as long as it can be.
  note: (step: Parameters<typeof add>[1]) => boolean;
  change: (edit: (steps: Step[]) => Step[]) => void;
  finish: () => void;
  discard: () => void;
  write: () => void;
};
const secret = "Leave passwords and keys out.";
const held = {
  private:
    "Paused by itself. This screen may be private, or Posse couldn’t check it, so that step was left out. Resume when you’re past it, or add the step in your own words.",
  full: "Paused. This is as long as one task can be. Finish, or remove a step.",
  away: "The computer is back. It had stopped answering, so this was paused. Your steps are still here. If the last thing you did is missing, resume and do it again.",
  hidden: "Paused while this window was out of sight.",
};
export type Held = keyof typeof held;

// Why there is nothing to do on the computer right now, or nothing if there is.
export function condition(
  mode: State["mode"] | undefined,
  {
    error,
    retrying,
    slow,
  }: { error: string; retrying: boolean; slow: boolean },
) {
  if (mode === "care")
    return "This computer is being looked after. Try again in a moment.";
  if (mode === "busy")
    return "Another window has control of this computer. You can start once it’s free.";
  if (mode === "off") return "The computer is off.";
  if (mode) return "";
  return retrying
    ? "The computer stopped answering. Trying again…"
    : error
      ? "The computer didn’t answer."
      : slow
        ? "Still starting. The first time can take a minute or two."
        : "Starting the computer…";
}

// One recorded line. What nobody but the person can know is asked right there.
function Row({
  step,
  number,
  noting,
  change,
  reword,
  remove,
  note,
  done,
}: {
  step: Step;
  // Notes have none.
  number?: number;
  // The next explanation goes here.
  noting: boolean;
  change: (step: Step) => void;
  // Says whether these words can stay.
  reword: (words: string) => boolean;
  remove: () => void;
  note: () => void;
  done: () => void;
}) {
  const asks =
    step.kind === "place"
      ? "What did you click?"
      : step.kind === "typed"
        ? "What goes here? Not the text itself."
        : undefined;
  const words = "words" in step ? step.words : "";
  const [naming, name] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (naming) box.current?.focus();
  }, [naming]);
  const text = line(step);
  // Words of their own can be corrected where they stand. They only count once
  // they are done with, so half a word is never a step.
  const own = step.kind === "say" && !!step.own;
  const [draft, type] = useState<string>();
  const [refused, refuse] = useState(false);
  // Leaving the box keeps the words, and Escape leaves it too.
  const dropped = useRef(false);
  function put(on: boolean) {
    if (draft === undefined || dropped.current) return;
    if (draft.trim() && !reword(draft)) return refuse(true);
    type(undefined);
    refuse(false);
    if (on) done();
  }
  const shown = unclear(text) ? (
    nameless(text)
  ) : number ? (
    <Words>{text}</Words>
  ) : (
    text.slice(6)
  );
  return (
    <li
      data-asks={(asks && !words.trim()) || draft !== undefined || undefined}
      data-note={!number || undefined}
      data-noting={noting || undefined}
    >
      <i aria-hidden="true">{number}</i>
      {draft !== undefined ? (
        <input
          autoFocus
          aria-label={number ? "Words of step " + number : "Words of this note"}
          aria-invalid={refused || undefined}
          autoComplete="off"
          maxLength={200}
          value={draft}
          onChange={(e) => {
            type(e.target.value);
            refuse(false);
          }}
          onBlur={() => put(false)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") {
              e.preventDefault();
              put(true);
            } else if (e.key === "Escape") {
              // Takes back the words, and leaves the lesson open.
              e.preventDefault();
              dropped.current = true;
              type(undefined);
              refuse(false);
              done();
            }
          }}
        />
      ) : own ? (
        <button
          type="button"
          className="teach-rename"
          title="Change the words"
          onClick={() => {
            dropped.current = false;
            type(number ? text : text.slice(6));
          }}
        >
          {shown}
        </button>
      ) : asks && words.trim() && !naming ? (
        <button
          type="button"
          className="teach-rename"
          title="Change the words"
          onClick={() => name(true)}
        >
          {shown}
        </button>
      ) : (
        <span>{shown}</span>
      )}
      <span className="teach-tools">
        {number && (
          <button
            type="button"
            aria-label={"Add a note to step " + number}
            aria-pressed={noting}
            title="Add a note"
            onClick={note}
          >
            <MessageSquarePlus />
          </button>
        )}
        <button
          type="button"
          aria-label={number ? "Remove step " + number : "Remove note"}
          title="Remove"
          onClick={remove}
        >
          <X />
        </button>
      </span>
      {asks && (naming || !words.trim()) && "words" in step && (
        <input
          ref={box}
          aria-label={asks + " Step " + number}
          placeholder={
            step.kind === "place" ? asks : "What goes here, like “report name”?"
          }
          autoComplete="off"
          maxLength={80}
          value={words}
          // Stays open until they are done with it.
          onFocus={() => name(true)}
          onBlur={() => name(false)}
          onChange={(e) => change({ ...step, words: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            name(false);
            done();
          }}
        />
      )}
      {(refused || !safeTask(words)) && <small role="alert">{secret}</small>}
    </li>
  );
}

export function Demonstration({
  lesson,
  mode,
  task,
  recording,
  returns,
  held: why,
  busy,
  error,
  retrying,
  first,
  reconnect,
  power,
  start,
  pause,
  back,
  press,
  end,
  children,
}: {
  lesson: Lesson;
  mode?: State["mode"];
  task?: string;
  recording: boolean;
  // Whether the bot had the computer before, and so gets it back.
  returns: boolean;
  held?: Held;
  busy: boolean;
  error: string;
  retrying: boolean;
  // Escape on the screen comes here.
  first: RefObject<HTMLButtonElement | null>;
  reconnect: () => void;
  power: () => void;
  start: (app?: string) => Promise<void>;
  pause: () => void;
  back: () => void;
  // Keys the window keeps for itself.
  press: (key: "Tab" | "Escape") => void;
  end: () => Promise<void>;
  children: ReactNode;
}) {
  const { bot, steps } = lesson;
  const [words, say] = useState(""),
    [problem, fail] = useState(""),
    [app, open] = useState("");
  const [begun, begin] = useState(steps.length > 0);
  const [asking, ask] = useState(false);
  const [leaving, leave] = useState(false);
  const [about, explainStep] = useState<number>();
  const [gone, forget] = useState<ReturnType<typeof remove>["gone"]>();
  const list = useRef<HTMLOListElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const goal = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // A phone would cover the screen with its keyboard.
    if (!begun && matchMedia("(pointer: fine)").matches) goal.current?.focus();
  }, []);
  const newest = steps.at(-1)?.id;
  useEffect(() => {
    // Only the list moves. The screen has to stay under the pointer.
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [newest]);
  useEffect(() => {
    if (recording) begin(true);
  }, [recording]);
  // Answers the question that is open, and leaves the lesson as it is.
  function stay() {
    ask(false);
    first.current?.focus();
  }
  useEscape(asking, stay);
  const slow = useSlow(!mode && !error && !retrying);
  const ready = !!mode && ["view", "paused", "manual"].includes(mode);
  const trouble = condition(mode, { error, retrying, slow });
  async function close(then: () => void) {
    if (leaving) return;
    leave(true);
    await end();
    then();
  }
  const go = (
    <button
      type="button"
      className="white"
      ref={recording ? undefined : first}
      disabled={busy || leaving || !ready}
      onClick={() => void start(begun || mode !== "view" ? "" : app)}
    >
      {busy && ready
        ? "Getting ready…"
        : begun
          ? "Resume"
          : task
            ? "Stop its work and start recording"
            : "Start recording"}
    </button>
  );
  // Numbers skip the notes, which belong to the step above.
  let count = 0;
  const numbers = steps.map((step) => (isNote(step) ? undefined : ++count));
  const target = steps.findIndex((s) => s.id === about);
  // Nothing to explain yet, or something was left out on purpose.
  const own = target < 0 && (!count || (why === "private" && !recording));
  function put(asNote: boolean) {
    if (!words.trim()) return;
    if (!safeTask(words)) {
      fail(secret);
      return;
    }
    lesson.change(
      (now) =>
        (asNote ? explain(now, words, about) : describe(now, words)) ?? now,
    );
    fail("");
    say("");
    explainStep(undefined);
    back();
  }
  const fix =
    mode === "off" ? (
      <button type="button" className="white" disabled={busy} onClick={power}>
        Start desktop
      </button>
    ) : (
      !mode &&
      (error || retrying) && (
        <button type="button" onClick={reconnect}>
          Reconnect
        </button>
      )
    );
  return (
    <div
      className="computer teach"
      data-state={recording ? "recording" : begun ? "paused" : "ready"}
    >
      <Path at="show" />
      {/* Beside the screen, which never moves for it. */}
      {asking && (
        <div
          className="teach-notice teach-aside"
          role="group"
          aria-label="Cancel lesson"
        >
          <small>
            Throw away{" "}
            {steps.length === 1
              ? "this step"
              : "these " + steps.length + " steps"}
            ?
          </small>
          <div className="teach-actions">
            <button
              type="button"
              disabled={leaving}
              onClick={() => void close(lesson.discard)}
            >
              Throw away
            </button>
            <button type="button" autoFocus onClick={stay}>
              Keep going
            </button>
          </div>
        </div>
      )}
      {begun && !recording && why && !asking && !trouble && (
        <p className="teach-notice teach-aside" role="status">
          {held[why]}
        </p>
      )}
      {!!steps.length && trouble && !asking && (
        <p className="teach-notice teach-aside" role="status">
          {steps.length === 1
            ? "Your step is still here."
            : "Your " + steps.length + " steps are still here."}{" "}
          You can go on correcting, or finish without the computer.
        </p>
      )}
      <div className="teach-stage">
        <div className="teach-status">
          <span role="status">
            <i aria-hidden="true" />
            <strong>
              {leaving
                ? "Finishing…"
                : recording
                  ? "Recording"
                  : begun
                    ? "Paused"
                    : "Not recording yet"}
            </strong>
            <small>
              {trouble ||
                (recording
                  ? "Click the screen and do the task."
                  : begun && !why && mode === "manual"
                    ? "Nothing you do now is written down."
                    : "")}
            </small>
          </span>
          {begun && (
            <span className="teach-actions">
              {recording ? (
                <button
                  type="button"
                  ref={first}
                  disabled={leaving}
                  onClick={pause}
                >
                  Pause
                </button>
              ) : (
                fix || go
              )}
              <button
                type="button"
                className={recording ? "white" : ""}
                disabled={!steps.length || leaving}
                onClick={() => void close(lesson.finish)}
              >
                Finish
              </button>
              <button
                type="button"
                disabled={leaving || asking}
                onClick={() =>
                  steps.length ? ask(true) : void close(lesson.discard)
                }
              >
                Cancel
              </button>
            </span>
          )}
        </div>
        {children}
        {error && !!mode && (
          <small role="alert">
            {error}
            {recording && " If the last thing you did is missing, do it again."}
          </small>
        )}
        {mode === "manual" && (
          <div className="desk-tools">
            <button type="button" onClick={() => press("Tab")}>
              Tab
            </button>
            <button type="button" onClick={() => press("Escape")}>
              Esc
            </button>
            <small>Press Escape on the keyboard to leave the screen.</small>
          </div>
        )}
      </div>
      <div className="teach-guide">
        {!begun ? (
          <>
            <h3>
              {lesson.more
                ? "Show " + bot + " more"
                : "Show " + bot + " how it’s done"}
            </h3>
            <p>
              {lesson.more
                ? "Go on where the steps end. New ones go below the ones you have."
                : "Do the task once on this computer. Each step is written down here, and you check them before anything is saved."}
            </p>
            {!lesson.more && (
              <label>
                What will you show?
                <input
                  ref={goal}
                  autoComplete="off"
                  maxLength={80}
                  placeholder="Export the weekly report"
                  value={lesson.name}
                  onChange={(e) => lesson.rename(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    // Recording itself takes a press of its own.
                    first.current?.focus();
                  }}
                />
              </label>
            )}
            {mode === "view" && (
              <label>
                Start with
                <select value={app} onChange={(e) => open(e.target.value)}>
                  <option value="">What’s on the screen now</option>
                  <option value="chromium">The browser</option>
                  <option value="mousepad">The text editor</option>
                </select>
              </label>
            )}
            <p className="teach-private">
              Posse never keeps what you type or copy, or a picture of the
              screen. Pause before you sign in anywhere.
            </p>
            {task && (
              <small>
                {bot} is working on this computer. Starting stops that.
              </small>
            )}
            {fix || go}
            <div className="teach-quiet">
              <button
                type="button"
                disabled={leaving}
                onClick={() => void close(lesson.write)}
              >
                {lesson.more ? "Back to the steps" : "Write the steps instead"}
              </button>
            </div>
          </>
        ) : (
          <>
            <h3>{lesson.name.trim() || "Steps so far"}</h3>
            {!steps.length && (
              <p>
                {recording
                  ? "Do the first step on the screen. It shows up here."
                  : "Nothing written down yet."}
              </p>
            )}
            {!!steps.length && (
              <ol
                className="teach-steps"
                aria-label="Recorded steps"
                ref={list}
              >
                {steps.map((step, i) => (
                  <Row
                    key={step.id}
                    step={step}
                    number={numbers[i]}
                    noting={step.id === about}
                    change={(next) =>
                      lesson.change((now) =>
                        now.map((s) => (s.id === next.id ? next : s)),
                      )
                    }
                    reword={(words) => {
                      const next = reword(steps, step.id, words);
                      if (next)
                        lesson.change(
                          (now) => reword(now, step.id, words) ?? now,
                        );
                      return !!next;
                    }}
                    remove={() => {
                      const taken = remove(steps, step.id);
                      lesson.change((now) => remove(now, step.id).steps);
                      forget(taken.gone);
                      if (step.id === about) explainStep(undefined);
                    }}
                    note={() => {
                      explainStep(step.id === about ? undefined : step.id);
                      box.current?.focus();
                    }}
                    done={back}
                  />
                ))}
              </ol>
            )}
            {gone && (
              <div className="teach-undo" role="status">
                <small>Removed.</small>
                <button
                  type="button"
                  onClick={() => {
                    lesson.change((now) => restore(now, gone));
                    forget(undefined);
                  }}
                >
                  Undo
                </button>
              </div>
            )}
            <form
              className="teach-say"
              onSubmit={(e) => {
                e.preventDefault();
                put(!own);
              }}
            >
              <input
                ref={box}
                aria-label="Explain this step"
                placeholder={
                  target >= 0
                    ? "Note on step " + numbers[target]
                    : own
                      ? count
                        ? "Say what the missing step does"
                        : "Say a step, or what this is about"
                      : "Explain the last step"
                }
                autoComplete="off"
                maxLength={200}
                value={words}
                onChange={(e) => {
                  say(e.target.value);
                  fail("");
                }}
              />
              {/* Enter does what comes first. */}
              {(own ? [false, true] : [true, false]).map((asNote) => (
                <button
                  key={String(asNote)}
                  type="button"
                  disabled={!words.trim()}
                  onClick={() => put(asNote)}
                >
                  {asNote ? "Add note" : "Add as a step"}
                </button>
              ))}
            </form>
            {problem && <small role="alert">{problem}</small>}
            <small>
              Nothing is saved yet. After Finish you check the steps, and{" "}
              {returns
                ? bot + " gets this computer back."
                : "this computer stays paused, as it was before."}
            </small>
          </>
        )}
      </div>
    </div>
  );
}
export function useSlow(waiting: boolean) {
  const [slow, set] = useState(false);
  useEffect(() => {
    set(false);
    if (!waiting) return;
    const timer = setTimeout(() => set(true), 8000);
    return () => clearTimeout(timer);
  }, [waiting]);
  return slow;
}

const commands = {
  mac: "npm run computers",
  linux: "sudo env POSSE_SCREENS=1 ./posse install --install-deps",
};
// Asks what this workspace has before anything starts, so a missing computer
// is a page that helps and not an error on a black screen.
export function TeachOnComputer({
  bot,
  name,
  own,
  write,
  without,
  children,
}: {
  bot: string;
  name: string;
  // Whether this bot has a private computer at all.
  own: boolean;
  write: () => void;
  // Trying a task goes on without a computer.
  without?: ReactNode;
  children: (remote: boolean) => ReactNode;
}) {
  const [found, set] = useState<"here" | "remote" | "no" | "lost">();
  const [tries, again] = useState(0);
  const [copied, copy] = useState("");
  useEffect(() => {
    if (!own) return;
    let active = true;
    set(undefined);
    api("computer", bot, { op: "targets" })
      .then((r) => active && set(r.local ? "here" : r.remote ? "remote" : "no"))
      .catch(() => active && set("lost"));
    return () => {
      active = false;
    };
  }, [bot, own, tries]);
  if (own && (found === "here" || found === "remote"))
    return children(found === "remote");
  if (own && !found)
    return (
      <div className="teach-setup" role="status">
        <Monitor />
        <p>Looking for {name}’s computer…</p>
      </div>
    );
  if (without) return without;
  const command = (key: keyof typeof commands) => (
    <span className="teach-command">
      <code>{commands[key]}</code>
      <button
        type="button"
        onClick={() =>
          void navigator.clipboard
            .writeText(commands[key])
            .then(() => copy(key))
            .catch(() => copy(""))
        }
      >
        {copied === key ? "Copied" : "Copy"}
      </button>
    </span>
  );
  const lost = own && found === "lost";
  const retry = (main: boolean) => (
    <button
      type="button"
      className={main ? "white" : ""}
      onClick={() => again((n) => n + 1)}
    >
      Check again
    </button>
  );
  return (
    <div className="teach-setup">
      <Monitor />
      {lost ? (
        <>
          <h3>Posse can’t reach the computer right now</h3>
          <p>
            Check that Posse is still connected, then try again. You can also
            describe the steps meanwhile.
          </p>
        </>
      ) : !own ? (
        <>
          <h3>{name} has no computer</h3>
          <p>
            You can still teach {name} by describing the steps. To show them on
            a screen, choose a bot that has a computer.
          </p>
        </>
      ) : (
        <>
          <h3>{name} doesn’t have a computer yet</h3>
          <p>
            Showing a task happens on a computer of {name}’s own, so yours is
            never touched. Until that is set up, you can describe the steps
            instead. {name} follows them the same way.
          </p>
        </>
      )}
      <div className="teach-actions">
        {lost && retry(true)}
        <button type="button" className={lost ? "" : "white"} onClick={write}>
          Describe the steps
        </button>
      </div>
      {own && !lost && (
        <details>
          <summary>Set up a computer for {name}</summary>
          <p>
            This is done once for the whole workspace, in a terminal. It makes a
            separate Linux computer that takes up to 14 GB. If that isn’t your
            thing, somebody who knows terminals can do it for you.
          </p>
          <ol>
            <li>
              On the computer Posse runs on, open a terminal in the folder with
              Posse’s source code. The downloaded app alone doesn’t have it.
            </li>
            <li>
              On a Mac, with Lima installed, run
              {command("mac")}
              On a Linux server, run
              {command("linux")}
            </li>
            <li>Quit Posse, open it again and come back here.</li>
          </ol>
          {retry(false)}
        </details>
      )}
    </div>
  );
}
