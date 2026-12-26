import { lazy, Suspense, useLayoutEffect, useRef } from "react";
import { closing } from "./changes.ts";
import { busy, type Message } from "./thread.ts";

const Formatted = lazy(() => import("./formatted.tsx"));
export type Turn = Pick<Message, "id" | "text" | "status" | "detail" | "steps">;
export type Asked = { id: string; question: string };
// Until the chat has heard about a question that was sent, it is still open.
export const waiting = (turn?: Turn) => !turn || busy(turn.status);
// Something in the chat waits for this person, such as an email to look at.
export const needsChat = (turn?: Turn) =>
  !!turn &&
  (["review", "approval"].includes(turn.status) ||
    !!turn.steps?.some((step) => step.state === "asks"));
const ended = (turn?: Turn) =>
  turn && !waiting(turn)
    ? closing(turn.steps, turn.status, turn.detail)
    : undefined;
// It ended without an answer, so the bot may never have looked at the picture.
export const unanswered = (turn?: Turn) =>
  !!turn && !turn.text && !!ended(turn)?.text;
export const progress = (name: string, turn?: Turn) =>
  needsChat(turn)
    ? `${name} needs you in the chat.`
    : waiting(turn)
      ? turn?.text
        ? `${name} is answering…`
        : `${name} is looking…`
      : ended(turn)?.text
        ? `${name} couldn’t finish.`
        : `${name} answered.`;

// What was asked here and the answers, beside what they are about. The chat has
// the same messages, so nothing here is a second copy to keep.
export function PointReply({
  name,
  asked,
  turns,
  stop,
  again,
  close,
}: {
  name: string;
  asked: readonly Asked[];
  turns?: readonly Turn[];
  // Ends the answer that is being written.
  stop?: () => void;
  // Puts a question back in the box.
  again: (question: string) => void;
  close: () => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const last = asked.at(-1)!;
  const turn = turns?.find((t) => t.id === last.id);
  const open = waiting(turn),
    end = ended(turn);
  // The newest question goes to the top, and its answer grows below it. Someone
  // who scrolls meanwhile stays where they are.
  useLayoutEffect(() => {
    const newest = list.current?.lastElementChild as HTMLElement | null;
    if (newest) list.current!.scrollTop = newest.offsetTop;
  }, [last.id]);
  return (
    <div className="point-reply">
      <div
        ref={list}
        className="point-answer"
        tabIndex={0}
        role="group"
        aria-label={name + "’s answer"}
      >
        {asked.map(({ id, question }) => {
          const one = turns?.find((t) => t.id === id);
          const why = ended(one)?.text;
          return (
            <div className="point-exchange" key={id}>
              <p className="point-asked">{question}</p>
              {one?.text && (
                <Suspense fallback={<div className="reply">{one.text}</div>}>
                  <Formatted text={one.text} />
                </Suspense>
              )}
              {why && <small>{why}</small>}
            </div>
          );
        })}
      </div>
      <small
        className={open || needsChat(turn) ? "" : "point-said"}
        role="status"
      >
        {progress(name, turn)}
      </small>
      <div className="point-more">
        <button type="button" onClick={close}>
          Continue in chat
        </button>
        {open && turn && stop && (
          <button type="button" onClick={stop}>
            Stop
          </button>
        )}
        {end?.text && end.again && (
          <button type="button" onClick={() => again(last.question)}>
            Edit and ask again
          </button>
        )}
      </div>
    </div>
  );
}
