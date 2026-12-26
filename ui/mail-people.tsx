import {
  Fragment,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { isAddress } from "../controller/app-actions.ts";
import type { Box } from "../controller/mail-rules.ts";
import { goes, pasted, people, type Goes } from "../controller/recipients.ts";
import { MailLine, MailRow } from "./mail-line.tsx";
import type { Boxes, Pen } from "./pen.ts";

const names: Record<Goes, string> = { to: "To", cc: "Cc", bcc: "Bcc" };
// “Ana <ana@example.com>, Leo <leo@example.com>” from another program becomes
// the addresses in it. Nobody is left out, and no two of them grow together.
function paste(e: ClipboardEvent<HTMLTextAreaElement>) {
  const words = pasted(e.clipboardData.getData("text/plain"));
  if (!words) return;
  e.preventDefault();
  const { value, selectionStart, selectionEnd } = e.currentTarget;
  const before = value.slice(0, selectionStart);
  const after = value.slice(selectionEnd);
  const whole = (text = "") => isAddress(text);
  const start =
    /[^,;\s]$/.test(before) && whole(people(before).at(-1)) ? ", " : "";
  const end = /^[^,;\s]/.test(after) && whole(people(after)[0]) ? ", " : "";
  // The browser's own undo knows about it this way.
  document.execCommand("insertText", false, start + words + end);
}

// Everyone it goes to. Cc and Bcc only take room once somebody is in there, or
// once they are asked for.
export function MailPeople({
  boxes,
  pen,
  from,
  wrong,
  about,
  note,
  next,
  away,
}: {
  boxes: Boxes;
  pen: Pen;
  from?: string;
  wrong: (box: Box) => string | undefined;
  about: (box: Box) => string | undefined;
  note: (box: Box) => ReactNode;
  next: (e: KeyboardEvent) => void;
  away: (box: Box) => () => void;
}) {
  // One that was there stays, also while it is empty, so nothing jumps.
  const seen = useRef(new Set<Goes>(["to"]));
  const [asked, ask] = useState<Goes>();
  const all = goes.filter((box) => boxes[box] !== undefined);
  for (const box of all) if (pen.read(box)) seen.current.add(box);
  const there = all.filter((box) => seen.current.has(box));
  const more = all.filter((box) => !seen.current.has(box));
  const add = more.length > 0 && (
    <div className="mail-more">
      {more.map((box) => (
        <button
          key={box}
          type="button"
          aria-label={"Add " + names[box]}
          onClick={() => {
            seen.current.add(box);
            ask(box);
          }}
        >
          {names[box]}
        </button>
      ))}
    </div>
  );
  return (
    <dl>
      {from && (
        <div>
          <dt>From</dt>
          <dd>{from}</dd>
        </div>
      )}
      {/* The service answers whoever wrote, and doesn't say who that is. */}
      {!there.includes("to") && all.length > 0 && (
        <MailRow name="To" end={add}>
          <span className="mail-sender">Whoever sent that email</span>
        </MailRow>
      )}
      {there.map((box) => (
        <Fragment key={box}>
          <MailRow name={names[box]} end={box === "to" && add}>
            <MailLine
              inputMode="email"
              data-box={box}
              aria-label={names[box]}
              placeholder={
                box === "to"
                  ? "Enter the address"
                  : box === "bcc"
                    ? "Nobody else sees these"
                    : "Enter an address"
              }
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              autoFocus={asked === box}
              aria-invalid={!!wrong(box) || undefined}
              aria-describedby={about(box)}
              value={pen.read(box)}
              onPaste={paste}
              onChange={(e) =>
                pen.type(box, e.target.value.replace(/[\r\n]+/g, ", "))
              }
              onKeyDown={next}
              onBlur={away(box)}
            />
            {note(box)}
          </MailRow>
        </Fragment>
      ))}
    </dl>
  );
}
