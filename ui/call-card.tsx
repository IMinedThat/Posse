import { useState } from "react";
import { AudioLines } from "lucide-react";
import { api } from "./bots.tsx";

import "./call-ending.css";

export type Spoken = {
  id: string;
  title: string;
  seconds: number;
  cut?: boolean;
  followUp?: boolean;
};
type Line = { seq: number; speaker: "person" | "bot"; value: string };
const length = (seconds: number) =>
  [Math.floor(seconds / 60), seconds % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");

// A finished call, as one quiet line. The words are only loaded when opened.
export function CallCard({
  bot,
  name,
  call,
}: {
  bot: string;
  name: string;
  call: Spoken;
}) {
  const [open, toggle] = useState(false),
    [lines, write] = useState<Line[]>(),
    [failed, fail] = useState(false);
  function flip() {
    toggle(!open);
    if (open || lines) return;
    fail(false);
    api("calls", bot, { op: "read", call: call.id })
      .then((found) => write(found.lines))
      .catch(() => fail(true));
  }
  return (
    <div className="call-card" data-follow-up={call.followUp || undefined}>
      <button
        type="button"
        aria-expanded={open}
        aria-label={`Voice call, ${call.title}, ${length(call.seconds)}${call.cut ? ", interrupted" : ""}`}
        title={open ? "Hide transcript" : "Show transcript"}
        onClick={flip}
      >
        <AudioLines aria-hidden="true" />
        <span>{call.title}</span> ·{" "}
        <span className="length">{length(call.seconds)}</span>
        {call.cut && <span className="call-interrupted">Interrupted</span>}
      </button>
      {open && (
        <div
          className="call-words"
          role="region"
          aria-label={"Transcript of " + call.title}
          tabIndex={0}
        >
          {lines?.map((l) => (
            <div key={l.seq}>
              <b>{l.speaker === "bot" ? name : "You"}</b> {l.value}
            </div>
          ))}
          {!lines && (
            <div role={failed ? "alert" : "status"}>
              {failed ? "Couldn’t load the transcript." : "Loading…"}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
