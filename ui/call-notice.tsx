import { useEffect, useState } from "react";
import { Laptop } from "lucide-react";
import "./call-notice.css";
import { voiceMark } from "./accounts.tsx";
import { type CallRoute, type Part, parts, readerOf } from "./call-route.ts";
import { sources, voiceOf } from "./speech.ts";

const mark = (who: string) =>
  who === "mac" ? (
    <Laptop />
  ) : (
    voiceMark(who === "chatgpt" || who === "api-key" ? "openai" : who)
  );
// Who gets what on a call, and what that may cost.
export function Where({ rows }: { rows: Part[] }) {
  return (
    <ul className="call-where">
      {rows.map((row) => (
        <li key={row.who + row.name}>
          <span className="who" aria-hidden="true">
            {mark(row.who)}
          </span>
          <div>
            <b>{row.name}</b>
            <span>{row.gets}</span>
            {row.cost && <small>{row.cost}</small>}
          </div>
        </li>
      ))}
    </ul>
  );
}
// Shown before the microphone opens, until it has been read once.
export function CallNotice({
  rows,
  start,
  cancel,
}: {
  rows: Part[];
  start: () => void;
  cancel: () => void;
}) {
  return (
    <div className="call-notice">
      <div
        className="call-notice-text"
        role="region"
        aria-label="Where your words go"
        tabIndex={0}
      >
        <div>
          The microphone is still off. Here is where your words will go:
        </div>
        <Where rows={rows} />
      </div>
      <div className="call-notice-end">
        <small>You’ll only see this again if it changes.</small>
        <button type="button" className="wide" onClick={cancel}>
          Not now
        </button>
        <button type="button" className="wide go" onClick={start}>
          Start call
        </button>
      </div>
    </div>
  );
}
// The same lines during a call, for the voice that is picked right now.
export function CallWhere({
  route,
  bot,
  name,
  voice,
}: {
  route: CallRoute;
  bot: string;
  name: string;
  // Changes when another voice is picked.
  voice: number;
}) {
  const [rows, set] = useState<Part[]>();
  useEffect(() => {
    let gone = false;
    void sources().then(
      (found) =>
        !gone && set(parts(route, name, readerOf(voiceOf(bot), found))),
    );
    return () => {
      gone = true;
    };
  }, [route, bot, name, voice]);
  if (!rows) return null;
  return (
    <details className="call-more">
      <summary>Where your words go</summary>
      <Where rows={rows} />
    </details>
  );
}
