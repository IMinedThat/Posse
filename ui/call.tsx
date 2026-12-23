import {
  cloneElement,
  type CSSProperties,
  type ReactElement,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  Captions,
  Mic,
  MicOff,
  PhoneOff,
  SlidersHorizontal,
} from "lucide-react";
import type { FaceProps } from "./avatar.tsx";
import { type Ear, hushes, listen, saidOver, speakable } from "./voice.ts";
import { say, saveVoice as save, voiceOf } from "./speech.ts";
import { VoicePicker } from "./voice-picker.tsx";

type Phase =
  "connecting" | "listening" | "hearing" | "thinking" | "speaking" | "failed";
const clock = (seconds: number) =>
  Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");

const speeds = [
  ["0.8", "Slower"],
  ["1", "Normal"],
  ["1.2", "Faster"],
  ["1.5", "Fastest"],
];

const lost = "Connection lost. Trying again…";
type Line = { seq: number; speaker: "person" | "bot"; value: string };
type Job = {
  id: string;
  prompt: string;
  label: string;
  state: string;
  told: boolean;
};
type Answer = { text?: string; line?: number; end?: boolean; job?: string };
async function ask(bot: string, input: object, leaving = false) {
  const result = await fetch("/calls?conversation=" + encodeURIComponent(bot), {
    method: "POST",
    // The last word still gets out while the window closes.
    keepalive: leaving,
    headers: {
      "X-Posse-Protocol": "3",
      authorization: "Bearer " + (sessionStorage.getItem("workspace") ?? ""),
    },
    body: JSON.stringify(input),
  });
  return {
    status: result.status,
    body: result.ok ? await result.json().catch(() => ({})) : {},
  };
}

// A spoken conversation with one bot. The talk stays here, longer work runs in
// the background, and the chat gets one card when it's over. It carries on in
// a small bar when its chat isn't open.
export function Call({
  bot,
  name,
  face,
  slot,
  held,
  forms,
  ready,
  send,
  back,
  end,
}: {
  bot: string;
  name: string;
  face: ReactElement<FaceProps>;
  // Where the card goes while this bot's chat is open.
  slot: HTMLElement | null;
  // Something else needs the person first, such as an approval.
  held: boolean;
  // Requests that open a form, which only the chat can show.
  forms: (text: string) => boolean;
  ready: boolean;
  send: (text: string) => void;
  back: () => void;
  end: (length: string) => void;
}) {
  const [phase, enter] = useState<Phase>("connecting"),
    [muted, mute] = useState(false),
    [problem, fail] = useState(""),
    [seconds, tick] = useState(0),
    // A voice sample is playing, which isn't part of the talk.
    [sampling, sample] = useState(false),
    [speed, hurry] = useState(() => voiceOf("speed") || "1"),
    [talkover, allow] = useState(() => voiceOf("talkover") !== "off"),
    [shown, show] = useState<"" | "words" | "settings">(""),
    [lines, write] = useState<Line[]>([]),
    [jobs, list] = useState<Job[]>([]),
    // A request that waits for its form in the chat.
    [form, put] = useState(""),
    // The sentence being read aloud, and the line it belongs to.
    [reading, read] = useState<{ line: number; at: number }>();
  const ear = useRef<Ear>(undefined),
    ring = useRef<HTMLElement>(null),
    scroll = useRef<HTMLDivElement>(null),
    call = useRef(""),
    // Whatever is said next makes earlier answers stale.
    turn = useRef(0),
    // What is being read, and how much of it was heard.
    speech = useRef({
      parts: [] as string[],
      line: 0,
      job: "",
      at: 0,
      chars: 0,
    }),
    silence = useRef<() => void>(undefined),
    // The microphone may still pick up its last words once it stops.
    voiced = useRef(""),
    // One request at a time keeps the transcript in order.
    work = useRef<Promise<unknown>>(Promise.resolve()),
    latest = useRef({ interrupt, reply, refresh, hangUp, hush, seconds });
  latest.current = { interrupt, reply, refresh, hangUp, hush, seconds };

  useEffect(() => {
    let gone = false;
    const id = (call.current = crypto.randomUUID());
    const said = () => voiced.current;
    const leave = () => void ask(bot, { op: "end", call: id, cut: true }, true);
    listen(bot, {
      level: (x) => ring.current?.style.setProperty("--level", x.toFixed(2)),
      hearing: (yes) => {
        if (yes) fail("");
        enter((now) =>
          yes ? "hearing" : now === "hearing" ? "listening" : now,
        );
      },
      writing: () => enter("thinking"),
      over: (words, finished) => {
        if (!saidOver(words, said(), finished)) return false;
        latest.current.interrupt();
        return true;
      },
      text: (words, mixed) => {
        const mine = mixed ? saidOver(words, said(), true) : words;
        if (!/[\p{L}\p{N}]/u.test(mine) || (mixed && hushes(mine)))
          return enter("listening");
        latest.current.reply(mine);
      },
      problem: (message) => {
        fail(message);
        enter("listening");
      },
    })
      .then(async (opened) => {
        if (gone) return opened.close();
        ear.current = opened;
        const { status } = await ask(bot, { op: "start", call: id });
        if (gone) return void ask(bot, { op: "end", call: id }, true);
        if (status !== 201)
          throw Error(
            status === 409
              ? "Calls need ChatGPT or Claude. Connect one in Settings, under Accounts."
              : "Couldn’t reach Posse. Try again.",
          );
        addEventListener("pagehide", leave);
        enter("listening");
      })
      .catch((error: Error) => {
        if (gone) return;
        ear.current?.close();
        fail(error.message);
        enter("failed");
      });
    return () => {
      gone = true;
      removeEventListener("pagehide", leave);
      ear.current?.close();
      turn.current++;
      if (!ear.current) return;
      void latest.current
        .hush()
        .then(() => ask(bot, { op: "end", call: id }, true));
    };
  }, [bot]);
  const connected = phase !== "connecting" && phase !== "failed";
  useEffect(() => {
    if (!connected) return;
    const timer = setInterval(() => {
      tick((n) => n + 1);
      void latest.current.refresh();
    }, 1000);
    return () => clearInterval(timer);
  }, [connected]);
  const review = held || !!form;
  const open = phase === "listening" || phase === "hearing";
  useEffect(() => {
    ear.current?.mode(
      muted || review || sampling || !connected
        ? "closed"
        : open
          ? "open"
          : talkover
            ? "guarded"
            : "closed",
    );
  }, [open, connected, muted, review, sampling, talkover]);
  // The form opens as soon as its chat is there to show it.
  useEffect(() => {
    if (!form || !ready || held || phase !== "listening") return;
    put("");
    send(form);
  }, [form, ready, held, phase]);
  // Finished work is mentioned once nobody is talking.
  const news = jobs.some(
    (j) => !j.told && ["done", "failed"].includes(j.state),
  );
  useEffect(() => {
    if (!news || phase !== "listening" || review) return;
    const wait = setTimeout(() => fetchReply({ op: "news" }), 700);
    return () => clearTimeout(wait);
  }, [news, phase, review]);
  useEffect(() => {
    scroll.current?.scrollTo({ top: scroll.current.scrollHeight });
  }, [shown, slot, lines.length]);

  function hangUp() {
    end(connected ? clock(latest.current.seconds) : "");
  }
  async function refresh() {
    try {
      const { status, body } = await ask(bot, {
        op: "state",
        call: call.current,
      });
      // It ended somewhere else, for example in another window.
      if (status === 404 || status === 410) return latest.current.hangUp();
      if (status !== 200) return;
      write(body.lines);
      list(body.jobs);
      fail((old) => (old === lost ? "" : old));
    } catch {
      fail(lost);
    }
  }
  function reply(text: string) {
    const chat = forms(text);
    if (chat) put(text);
    fetchReply({ op: "say", text, chat });
  }
  function fetchReply(input: { op: "say" | "news"; [key: string]: unknown }) {
    const mine = ++turn.current;
    if (input.op === "say") enter("thinking");
    work.current = work.current.then(async () => {
      if (input.op === "news" && mine !== turn.current) return;
      let answer: Answer = {};
      try {
        const { status, body } = await ask(bot, {
          ...input,
          call: call.current,
        });
        if (status === 410) return latest.current.hangUp();
        if (status !== 200) throw Error();
        fail("");
        answer = body;
      } catch {
        if (mine !== turn.current) return;
        fail("Couldn’t get an answer. Say that again.");
        return enter("listening");
      }
      void latest.current.refresh();
      // The person went on talking, so this was never heard.
      if (mine !== turn.current) {
        if (answer.line) await cut(answer.line, "", answer.job);
      } else if (answer.text) speak(answer);
    });
  }
  const cut = (line: number, heard: string, job?: string) =>
    ask(bot, { op: "cut", call: call.current, line, heard, job }).catch(
      () => {},
    );
  function speak({ text = "", line = 0, end: over, job = "" }: Answer) {
    const mine = turn.current;
    const parts = speakable(text, true);
    const current = (speech.current = { parts, line, job, at: 0, chars: 0 });
    const finish = () => {
      if (mine !== turn.current) return;
      speech.current = { ...current, parts: [], line: 0 };
      read(undefined);
      if (over) return latest.current.hangUp();
      enter((now) => (now === "hearing" ? now : "listening"));
    };
    voiced.current = parts.join(" ");
    if (!parts.length) return void setTimeout(finish, 1200);
    enter("speaking");
    silence.current = say(parts, voiceOf(bot), Number(speed) || 1, {
      start: (at) => {
        current.at = at;
        current.chars = 0;
        read({ line, at });
      },
      heard: (letters) => (current.chars = letters),
      problem: fail,
      end: finish,
    });
  }
  // Stops the voice, and notes how far it got.
  async function hush() {
    const { parts, line, job, at, chars } = speech.current;
    speech.current = { parts: [], line: 0, job: "", at: 0, chars: 0 };
    if (!parts.length) return;
    silence.current?.();
    const heard = [...parts.slice(0, at), parts[at].slice(0, chars)];
    await cut(line, heard.join(" ").trim(), job);
  }
  function interrupt() {
    turn.current++;
    read(undefined);
    const quiet = hush();
    work.current = work.current.then(() => quiet);
    enter("listening");
  }
  const status =
    phase === "failed"
      ? "Couldn’t start"
      : !slot && form
        ? "Open the chat to continue"
        : review
          ? "Waiting for your OK"
          : muted && open
            ? "Muted"
            : {
                connecting: "Connecting…",
                listening: "Listening",
                hearing: "Listening",
                thinking: "Thinking",
                speaking: "Speaking",
              }[phase];
  const live = cloneElement(face, {
    feeling:
      phase === "failed"
        ? "stuck"
        : phase === "speaking"
          ? "talking"
          : phase === "connecting" || phase === "thinking" || muted
            ? undefined
            : "listening",
    signal: phase === "thinking" && !review ? "working" : "",
  });
  const words = (
    <>
      <strong>{name}</strong>
      <span>
        <span role="status">{status}</span>
        {connected && <time>{clock(seconds)}</time>}
      </span>
    </>
  );
  const controls = (
    <>
      {connected && (
        <button
          type="button"
          aria-label={muted ? "Unmute" : "Mute"}
          title={muted ? "Unmute" : "Mute"}
          aria-pressed={muted}
          onClick={() => mute(!muted)}
        >
          {muted ? <MicOff className="mic" /> : <Mic className="mic" />}
        </button>
      )}
      <button
        type="button"
        className="hang-up"
        aria-label="Hang up"
        title="Hang up"
        onClick={hangUp}
      >
        <PhoneOff />
      </button>
    </>
  );
  const look = muted && open ? "muted" : phase;
  if (!slot)
    return (
      <div
        role="group"
        className="call away"
        aria-label={"Voice call with " + name}
        data-review={review || undefined}
      >
        <button
          type="button"
          className="return"
          title={"Back to " + name}
          aria-label={"Return to your call with " + name}
          onClick={back}
        >
          <span
            ref={(node) => void (ring.current = node)}
            className="caller"
            data-phase={look}
          >
            {live}
          </span>
          <span className="caller-name">{words}</span>
        </button>
        {controls}
      </div>
    );
  const stoppable = phase === "speaking" || (phase === "thinking" && !review);
  const working = jobs.filter((j) =>
    ["waiting", "working", "after"].includes(j.state),
  );
  const toggle = (
    page: "words" | "settings",
    label: string,
    icon: ReactElement,
  ) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-expanded={shown === page}
      onClick={() => show(shown === page ? "" : page)}
    >
      {icon}
    </button>
  );
  return createPortal(
    <div role="group" className="call" aria-label={"Voice call with " + name}>
      {connected && shown === "words" && (
        <div
          className="call-words"
          role="region"
          aria-label="Call transcript"
          tabIndex={0}
          ref={scroll}
        >
          {lines.map((l) => (
            <div key={l.seq}>
              <b>{l.speaker === "bot" ? name : "You"}</b>{" "}
              {reading?.line === l.seq
                ? speakable(l.value, true).map((part, i) => (
                    <span key={i} data-now={i === reading.at || undefined}>
                      {part}{" "}
                    </span>
                  ))
                : l.value}
            </div>
          ))}
          {!lines.length && <div>What you both say shows up here.</div>}
        </div>
      )}
      {connected && shown === "settings" && (
        <div className="call-settings" role="region" aria-label="Call settings">
          <VoicePicker
            bot={bot}
            name={name}
            speed={Number(speed) || 1}
            sampling={sample}
          />
          <label>
            Speed
            <select
              aria-label="Speed"
              value={speed}
              onChange={(e) => {
                hurry(e.target.value);
                save("speed", e.target.value);
              }}
            >
              {speeds.map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>
              Interrupt by talking
              <small>Turn off if a bot keeps stopping by itself.</small>
            </span>
            <input
              type="checkbox"
              checked={talkover}
              onChange={(e) => {
                allow(e.target.checked);
                save("talkover", e.target.checked ? "on" : "off");
              }}
            />
          </label>
        </div>
      )}
      <button
        type="button"
        ref={(node) => void (ring.current = node)}
        className="caller"
        data-phase={look}
        disabled={!stoppable}
        aria-label="Interrupt"
        title={stoppable ? "Interrupt" : undefined}
        onClick={() => {
          put("");
          interrupt();
        }}
      >
        {live}
      </button>
      <div className="caller-name">
        {words}
        {problem && <small role="alert">{problem}</small>}
      </div>
      {connected && toggle("words", "Transcript", <Captions />)}
      {connected && toggle("settings", "Call settings", <SlidersHorizontal />)}
      {controls}
      {working.length > 0 && (
        <ul className="call-jobs" aria-label="Working on">
          {working.map((j) => (
            <li key={j.id} data-state={j.state}>
              <i aria-hidden="true" />
              <span>{j.label}</span>
              {j.state === "after" && <small>after the call</small>}
            </li>
          ))}
        </ul>
      )}
    </div>,
    slot,
  );
}
// Talking instead of typing. The words land in the draft for review.
export function useVoiceTyping(bot: string, add: (text: string) => void) {
  const [on, set] = useState(false),
    [problem, fail] = useState("");
  const ear = useRef<Ear>(undefined),
    button = useRef<HTMLButtonElement>(null),
    write = useRef(add);
  write.current = add;
  useEffect(() => {
    if (!on) return;
    let gone = false;
    listen(bot, {
      level: (x) => button.current?.style.setProperty("--level", x.toFixed(2)),
      hearing: () => {},
      writing: () => {},
      text: (words) => {
        if (words) write.current(words);
      },
      problem: fail,
    }).then(
      (opened) => {
        if (gone) opened.close();
        else ear.current = opened;
      },
      (error: Error) => {
        fail(error.message);
        set(false);
      },
    );
    return () => {
      gone = true;
      ear.current?.close();
      ear.current = undefined;
    };
  }, [on, bot]);
  useEffect(() => set(false), [bot]);
  function toggle() {
    fail("");
    if (!on) return set(true);
    ear.current?.finish();
    // Leave the last words a moment to arrive.
    setTimeout(set, 900, false);
  }
  return { on, problem, toggle, button };
}
