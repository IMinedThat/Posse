import {
  useEffect,
  useId,
  useMemo,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { html, links, parse } from "../controller/mail-format.ts";
import {
  problemsWith,
  tooLong,
  type Box,
  type Problem,
} from "../controller/mail-rules.ts";
import { goes, people } from "../controller/recipients.ts";
import type { Step } from "../controller/steps.ts";
import { MailEditor } from "./mail-editor.tsx";
import { boxesOf } from "./mail-edits.ts";
import { MailLine } from "./mail-line.tsx";
import { MailPeople } from "./mail-people.tsx";
import type { Pen } from "./pen.ts";
import { useSteady } from "./steady.ts";
import { visit } from "./visit.ts";

// A link behind other words says where it goes.
function Links({ body }: { body: string }) {
  const all = useMemo(() => links(parse(body)), [body]);
  return (
    all.length > 0 && (
      <ul className="mail-links" aria-label="Links">
        {all.map(({ text, href }, i) => (
          <li key={i}>
            {text} → {href.replace(/^mailto:/i, "")}
          </li>
        ))}
      </ul>
    )
  );
}
// The text the way it arrives. controller/mail-format.ts writes this HTML
// itself, from a few tags and with every word escaped.
export function MailText({ body }: { body: string }) {
  const inside = useMemo(() => ({ __html: html(parse(body)) }), [body]);
  return (
    <>
      <div
        className="change-text mail-text"
        dir="auto"
        tabIndex={0}
        dangerouslySetInnerHTML={inside}
        onClick={(e) => {
          const link = (e.target as Element).closest("a");
          if (!link) return;
          e.preventDefault();
          if (/^https?:/i.test(link.href)) void visit(link.href);
        }}
      />
      <Links body={body} />
    </>
  );
}

// What keeps it from going out, in the order it is read.
export function problemsOf(step: Step, pen: Pen): Problem[] {
  const boxes = boxesOf(step);
  return problemsWith(
    Object.fromEntries(
      Object.keys(boxes).map((box) => [box, pen.read(box as Box)]),
    ),
    boxes.subject !== undefined,
  );
}

// Everyone on it right now, as it is typed.
export const reachOf = (step: Step, pen: Pen) =>
  goes.flatMap((box) =>
    boxesOf(step)[box] === undefined ? [] : people(pen.read(box)),
  );

// The email with every box open to change, right where it is read.
export function MailBoxes({
  step,
  pen,
  problems,
  asked,
  busy,
  sheet,
  tools,
}: {
  step: Step;
  pen: Pen;
  problems: Problem[];
  // They pressed Send, so whatever is missing says so.
  asked: boolean;
  // It is on its way out, or discarded, and can't be changed right now.
  busy: boolean;
  sheet: RefObject<HTMLDivElement | null>;
  // Where the formatting goes, beside Discard and Send.
  tools: HTMLElement | null;
}) {
  const id = useId();
  const boxes = boxesOf(step);
  const from = step.asked?.find(([name]) => name === "From")?.[1];
  // A box only complains once someone has been there.
  const [left, leave] = useState<Partial<Record<Box, boolean>>>({});
  // Too much text isn't kept, so that is said at once.
  const said = useSteady(
    problems.flatMap(({ box, text }) => {
      const long = tooLong(box, pen.read(box));
      return long
        ? [{ box, text: long + " Your last change isn’t saved until then." }]
        : asked || left[box]
          ? [{ box, text }]
          : [];
    }),
  );
  const wrong = (box: Box) => said.find((p) => p.box === box)?.text;
  const away = (box: Box) => () => {
    leave((old) => (old[box] ? old : { ...old, [box]: true }));
    void pen.save();
  };
  const about = (box: Box) => (wrong(box) ? id + box : undefined);
  const note = (box: Box): ReactNode =>
    wrong(box) && (
      <small id={id + box} className="mail-wrong" role="alert">
        {wrong(box)}
      </small>
    );
  // Enter goes on to the next box. Only Send sends.
  const next = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    const all = [...sheet.current!.querySelectorAll<HTMLElement>(".mail-box")];
    all[all.indexOf(e.target as HTMLElement) + 1]?.focus();
  };
  // Someone who opens another chat keeps what they typed.
  useEffect(() => () => void pen.save(), [pen]);
  return (
    <div className="change-sheet" ref={sheet} inert={busy}>
      {boxes.subject !== undefined && (
        <div className="mail-subject">
          <MailLine
            data-box="subject"
            aria-label="Subject"
            placeholder="Subject"
            aria-invalid={!!wrong("subject") || undefined}
            aria-describedby={about("subject")}
            value={pen.read("subject")}
            onChange={(e) =>
              pen.type("subject", e.target.value.replace(/[\r\n]+/g, " "))
            }
            onKeyDown={next}
            onBlur={away("subject")}
          />
          {note("subject")}
        </div>
      )}
      <MailPeople {...{ boxes, pen, from, wrong, about, note, next, away }} />
      <div data-box="body">
        <MailEditor
          value={pen.read("body")}
          change={(text) => pen.type("body", text)}
          leave={away("body")}
          name={boxes.subject === undefined ? "Reply" : "Message"}
          about={about("body")}
          busy={busy}
          slot={tools}
        />
        {note("body")}
      </div>
      <Links body={pen.read("body")} />
    </div>
  );
}
