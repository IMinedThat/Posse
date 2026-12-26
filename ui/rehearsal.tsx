import { useEffect, useRef, useState, type ReactNode } from "react";
import { nameless, target, unclear } from "./demonstration.ts";
import { Path, Words } from "./teach-steps.tsx";
export type Trial = {
  bot: string;
  // Right after a lesson, and whether that was shown or told.
  lesson?: "shown" | "told";
  title: string;
  steps: string[];
  // With the numbers of the steps that didn't fit, counted from 0.
  edit: (flagged: number[]) => void;
  use: () => void;
  close: () => void;
};
// What a bot leaves to the person, or asks about first.
const changing =
  /\b(?:stop|send|submit|export|publish|pay|purchase|sign in|delete|approve|save|upload|checkout|download)\b/i;

const said = (line: string) => (unclear(line) ? nameless(line) : line);

// Going through a task before the bot does. Works beside the bot's screen, and
// without one. Nothing here can click or type.
export function Rehearsal({
  trial,
  screen,
}: {
  trial: Trial;
  screen?: {
    frame: string;
    // What to say and do while there is no picture.
    trouble?: ReactNode;
    manual: boolean;
    // Whether the bot has to stop for a closer look.
    task?: string;
    busy: boolean;
    claim?: () => void;
    inspect: (x: number, y: number) => Promise<unknown>;
  };
}) {
  const { bot, steps } = trial;
  const current = useRef(0);
  const [index, step] = useState(0),
    [result, set] = useState(""),
    [busy, wait] = useState(false),
    // False is a step that needs work.
    [verdicts, judge] = useState<Record<number, boolean>>({});
  current.current = index;
  const [line, ...notes] = (steps[index] ?? "").split("\n");
  const over = index >= steps.length;
  const stop = changing.test(line);
  // Posse can compare a few common names with the screen. The rest is up to
  // the person looking at it.
  const label = target(line);
  const looking = !!screen?.manual && !!label && !over;
  const flagged = steps.flatMap((_, i) => (verdicts[i] === false ? [i] : []));
  // Ended early, so nothing is said about the steps nobody looked at.
  const missed = steps.filter((_, i) => verdicts[i] === undefined).length;
  // The buttons change at the end and at the start. The keys go along instead
  // of falling out of the dialog, and the heading says where they are.
  const head = useRef<HTMLHeadingElement>(null);
  const before = useRef(over);
  useEffect(() => {
    if (before.current !== over) head.current?.focus({ preventScroll: true });
    before.current = over;
  }, [over]);
  function go(to: number) {
    step(to);
    set("");
    wait(false);
  }
  function say(good: boolean) {
    judge({ ...verdicts, [index]: good });
    go(index + 1);
  }
  return (
    <div
      className="computer teach"
      data-state="trial"
      data-alone={!screen || undefined}
    >
      {trial.lesson && <Path at="try" shown={trial.lesson === "shown"} />}
      {screen && (
        <div className="teach-stage">
          <div className="teach-screen">
            {screen.frame ? (
              <img
                alt="Task test preview"
                draggable={false}
                src={screen.frame}
                className={looking ? "manual" : ""}
                onClick={async (e) => {
                  if (!looking || busy) return;
                  const box = e.currentTarget.getBoundingClientRect();
                  const at = index;
                  wait(true);
                  const name = await screen.inspect(
                    Math.floor(((e.clientX - box.left) * 1024) / box.width),
                    Math.floor(((e.clientY - box.top) * 680) / box.height),
                  );
                  // The answer belongs to the step that asked.
                  if (current.current !== at) return;
                  wait(false);
                  set(
                    !name || name === "pause"
                      ? "Posse can’t tell on this screen. Go by what you see."
                      : name === "position"
                        ? "Posse can’t name what’s there. Go by what you see."
                        : String(name).toLowerCase() === label.toLowerCase()
                          ? "That’s it: " + name + "."
                          : "That one is called " + name + ".",
                  );
                }}
              />
            ) : (
              <div className="waiting">{screen.trouble}</div>
            )}
          </div>
          {screen.frame && screen.trouble}
        </div>
      )}
      <div className="teach-guide">
        <h3 ref={head} tabIndex={-1}>
          {trial.title}
        </h3>
        {over ? (
          <>
            <p role="status">
              {flagged.length
                ? flagged.length === 1
                  ? "1 step needs work."
                  : flagged.length + " steps need work."
                : missed
                  ? "Nothing needs work so far."
                  : "All " +
                    steps.length +
                    " steps look right. Nothing has run yet."}
              {!!missed &&
                (missed === 1
                  ? " 1 step wasn’t checked."
                  : " " + missed + " steps weren’t checked.")}
            </p>
            {!!flagged.length && (
              <ul className="teach-flagged">
                {flagged.map((i) => (
                  <li key={i}>
                    {i + 1}. <Words>{said(steps[i].split("\n")[0])}</Words>
                  </li>
                ))}
              </ul>
            )}
            <div className="teach-actions">
              {flagged.length ? (
                <button
                  type="button"
                  className="white"
                  onClick={() => trial.edit(flagged)}
                >
                  Correct steps
                </button>
              ) : (
                <button type="button" className="white" onClick={trial.use}>
                  Use in chat
                </button>
              )}
              {!!missed && (
                <button
                  type="button"
                  onClick={() =>
                    go(steps.findIndex((_, i) => verdicts[i] === undefined))
                  }
                >
                  Go on
                </button>
              )}
              <button type="button" onClick={() => go(0)}>
                Go through it again
              </button>
              <button type="button" onClick={trial.close}>
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            <progress
              aria-label="Progress"
              max={steps.length}
              value={index + 1}
            />
            <section className="teach-now" aria-live="polite">
              <small>
                Step {index + 1} of {steps.length}
              </small>
              <strong>
                <Words>{said(line)}</Words>
              </strong>
              {notes.map((note) => (
                <small key={note}>{note}</small>
              ))}
              {verdicts[index] !== undefined && (
                <small>
                  {verdicts[index]
                    ? "You said this looks right."
                    : "You marked this one."}
                </small>
              )}
              {unclear(line) && (
                <small className="teach-careful">
                  {bot} can’t find this one. Mark it, and then say what it was.
                </small>
              )}
              {stop && (
                <small className="teach-careful">
                  This step can change or send something, or waits for you. Make
                  sure it says when to stop.
                </small>
              )}
            </section>
            {label && screen?.frame && (
              <div className="teach-look">
                {looking ? (
                  <small>Click it on the screen. Nothing is pressed.</small>
                ) : (
                  screen.claim && (
                    <>
                      <button
                        type="button"
                        disabled={screen.busy}
                        onClick={screen.claim}
                      >
                        Check its name on the screen
                      </button>
                      {screen.task && (
                        <small>This stops what {bot} is doing.</small>
                      )}
                    </>
                  )
                )}
                {result && <small role="status">{result}</small>}
              </div>
            )}
            <p>
              {screen?.frame
                ? "Could " + bot + " do this from these words alone?"
                : "Picture the screen. Could " +
                  bot +
                  " do this from these words alone?"}
            </p>
            <div className="teach-actions">
              <button type="button" className="white" onClick={() => say(true)}>
                Looks right
              </button>
              <button type="button" onClick={() => say(false)}>
                Needs work
              </button>
              {index > 0 && (
                <button type="button" onClick={() => go(index - 1)}>
                  Back
                </button>
              )}
            </div>
            <div className="teach-quiet">
              <button
                type="button"
                // What was marked is worth more than one press.
                onClick={() =>
                  flagged.length ? go(steps.length) : trial.close()
                }
              >
                End test
              </button>
              <small>Nothing is clicked, typed or sent.</small>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
