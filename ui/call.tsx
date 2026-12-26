import {
  cloneElement,
  type ReactElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  Captions,
  Mail,
  Mic,
  MicOff,
  PhoneOff,
  RotateCw,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { FaceProps } from "./avatar.tsx";
import { type Ear, hushes, listen, saidOver, speakable } from "./voice.ts";
import { say, saveVoice as save, sources, voiceOf } from "./speech.ts";
import { CallNotice, CallWhere } from "./call-notice.tsx";
import {
  type CallRoute,
  knows,
  learn,
  type Part,
  parts,
  readerOf,
  routeKey,
} from "./call-route.ts";
import { callState, type Phase } from "./call-state.ts";
import { folded, useEscape } from "./escape.ts";
import { VoicePicker } from "./voice-picker.tsx";
import "./call-handoff.css";

// Silence and steady speech often round to the same ring size.
function meter(node: HTMLElement | null, level: number) {
  if (!node) return;
  const next = level.toFixed(2);
  if (node.style.getPropertyValue("--level") !== next)
    node.style.setProperty("--level", next);
}

const clock = (seconds: number) =>
  Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");

const lost = "Connection lost. Trying again…";
const unreachable = "Couldn’t reach Posse. Try again.";
type Line = { seq: number; speaker: "person" | "bot"; value: string };
type Job = {
  id: string;
  prompt: string;
  label: string;
  state: string;
  told: boolean;
  // It is on a card in the chat, where they decide about it.
  waits?: boolean;
  // It needs a yes in the chat first, and the bot hasn't said so yet.
  asks?: boolean;
  news?: boolean;
};
// Their own words say more than a stand-in name.
const worded = ({ label, prompt }: Job) =>
  !/^(?:answer|task you gave me)$/.test(label)
    ? label
    : prompt.length > 60
      ? prompt.slice(0, 60).replace(/\s+\S*$/, "") + "…"
      : prompt;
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
  talking,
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
  // Whether the person agreed to the call, and it didn't fail to start.
  talking: (yes: boolean) => void;
  end: (length: string) => void;
}) {
  const [phase, enter] = useState<Phase>("connecting"),
    [muted, mute] = useState(false),
    [problem, fail] = useState(""),
    [seconds, tick] = useState(0),
    // A voice sample is playing, which isn't part of the talk.
    [sampling, sample] = useState(false),
    [talkover, allow] = useState(() => voiceOf("talkover") !== "off"),
    [shown, show] = useState<"" | "words" | "settings">(""),
    [lines, write] = useState<Line[]>([]),
    [jobs, list] = useState<Job[]>([]),
    // A request that waits for its form in the chat.
    [form, put] = useState(""),
    // The sentence being read aloud, and the line it belongs to.
    [reading, read] = useState<{ line: number; at: number }>(),
    // Where the words go, and what is said about it before the first call.
    [route, plan] = useState<CallRoute>(),
    [notice, explain] = useState<{ key: string; rows: Part[] }>(),
    // The microphone may open.
    [agreed, agree] = useState(false),
    [attempt, retry] = useState(0),
    [voice, turnVoice] = useState(0),
    [deaf, setDeaf] = useState(false),
    [stopped, stop] = useState(false);
  const group = useRef<HTMLDivElement>(null),
    // Opens the microphone again after it went away.
    reopen = useRef<() => Promise<void>>(undefined);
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

  useEscape(!!shown && !!slot, () => {
    if (!folded(group.current)) show("");
  });
  const pickedVoice = useCallback(() => turnVoice((n) => n + 1), []);
  // Find out who hears what first. The microphone stays off until then.
  useEffect(() => {
    let gone = false;
    const refuse = (message: string) => {
      fail(message);
      enter("failed");
    };
    void Promise.all([ask(bot, { op: "route" }), sources()]).then(
      ([{ status, body }, found]) => {
        if (gone) return;
        if (status !== 200) return refuse(unreachable);
        if (!body.ready)
          return refuse(
            "Calls need ChatGPT or Claude. Connect one in Settings, under Accounts.",
          );
        const reader = readerOf(voiceOf(bot), found);
        const key = routeKey(body, reader);
        plan(body);
        if (knows(key)) return agree(true);
        explain({ key, rows: parts(body, name, reader) });
        enter("asking");
      },
      () => gone || refuse(unreachable),
    );
    return () => {
      gone = true;
    };
  }, [bot, attempt]);
  useEffect(() => {
    if (phase === "asking") group.current?.focus();
  }, [phase, slot]);
  useEffect(() => {
    if (!agreed) return;
    let gone = false;
    const id = (call.current = crypto.randomUUID());
    const said = () => voiced.current;
    const leave = () => void ask(bot, { op: "end", call: id, cut: true }, true);
    const hear = async () => {
      const opened = await listen(bot, on);
      if (gone) return opened.close();
      // Only a connected call can enable speech. Reconnecting also goes
      // through the current mute, review and playback settings below.
      opened.mode("closed");
      ear.current = opened;
      setDeaf(false);
    };
    const on: Parameters<typeof listen>[1] = {
      level: (x) => meter(ring.current, x),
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
      lost: () => {
        ear.current?.close();
        reopen.current = reconnectEar;
        fail("The microphone was disconnected.");
        setDeaf(true);
        enter((now) => (now === "hearing" ? "listening" : now));
      },
    };
    const reconnectEar = async () => {
      reopen.current = undefined;
      try {
        await hear();
      } catch (error) {
        if (gone) return;
        reopen.current = reconnectEar;
        fail((error as Error).message);
      }
    };
    hear()
      .then(async () => {
        if (gone) return;
        const { status } = await ask(bot, { op: "start", call: id });
        if (gone) return void ask(bot, { op: "end", call: id }, true);
        if (status !== 201)
          throw Error(
            status === 409
              ? "Calls need ChatGPT or Claude. Connect one in Settings, under Accounts."
              : unreachable,
          );
        addEventListener("pagehide", leave);
        enter("listening");
      })
      .catch((error: Error) => {
        if (gone) return;
        ear.current?.close();
        // The browser's own words for a lost connection say little.
        fail(error instanceof TypeError ? unreachable : error.message);
        enter("failed");
      });
    return () => {
      gone = true;
      reopen.current = undefined;
      removeEventListener("pagehide", leave);
      ear.current?.close();
      turn.current++;
      if (!ear.current) return;
      void latest.current
        .hush()
        .then(() => ask(bot, { op: "end", call: id }, true))
        .catch(() => {});
      ear.current = undefined;
    };
  }, [bot, agreed]);
  const connected = !["asking", "connecting", "failed"].includes(phase);
  const onCall = agreed && phase !== "failed";
  // The list changes together with this card.
  useLayoutEffect(() => {
    if (!onCall) return;
    talking(true);
    return () => talking(false);
  }, [onCall]);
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
  useLayoutEffect(() => {
    ear.current?.mode(
      muted || review || sampling || !connected
        ? "closed"
        : open
          ? "open"
          : talkover
            ? "guarded"
            : "closed",
    );
  }, [open, connected, muted, review, sampling, talkover, deaf]);
  useEffect(() => {
    if (!stopped) return;
    const calm = setTimeout(stop, 1200, false);
    return () => clearTimeout(calm);
  }, [stopped]);
  // The form opens as soon as its chat is there to show it.
  useEffect(() => {
    if (!form || !ready || held || phase !== "listening") return;
    put("");
    send(form);
  }, [form, ready, held, phase]);
  // Finished work is mentioned once nobody is talking.
  const news = jobs.some(
    (j) => j.news || (!j.told && ["done", "failed"].includes(j.state)),
  );
  useEffect(() => {
    if (sampling || !news || phase !== "listening" || review) return;
    const wait = setTimeout(() => fetchReply({ op: "news" }), 700);
    return () => clearTimeout(wait);
  }, [news, phase, review, sampling]);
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
    silence.current = say(parts, voiceOf(bot), Number(voiceOf("speed")) || 1, {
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
    stop(true);
    enter("listening");
  }
  function begin() {
    if (notice) learn(notice.key);
    group.current?.focus();
    enter("connecting");
    agree(true);
  }
  function again() {
    group.current?.focus();
    fail("");
    setDeaf(false);
    enter("connecting");
    agree(false);
    retry(attempt + 1);
  }
  function reconnect() {
    fail("");
    void reopen.current?.();
  }
  const {
    status,
    look,
    face: pose,
  } = callState({
    phase,
    muted,
    review,
    away: !slot,
    form: !!form,
    deaf,
    lost: problem === lost,
    stopped,
  });
  const live = cloneElement(face, pose);
  const words = (
    <>
      <strong>{name}</strong>
      <span>
        <span role="status">{sampling ? "Previewing voice" : status}</span>
        {connected && <time>{clock(seconds)}</time>}
      </span>
    </>
  );
  const controls = (
    <>
      {connected && deaf && (
        <button
          type="button"
          aria-label="Reconnect microphone"
          title="Reconnect microphone"
          onClick={reconnect}
        >
          <RotateCw />
        </button>
      )}
      {connected && !deaf && (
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
      {/* Nothing to hang up on when it never started. */}
      {phase === "failed" || phase === "asking" ? (
        <button
          key="close"
          type="button"
          aria-label="Close"
          title="Close"
          onClick={hangUp}
        >
          <X />
        </button>
      ) : (
        <button
          key="hang-up"
          type="button"
          className="hang-up"
          aria-label="Hang up"
          title="Hang up"
          onClick={hangUp}
        >
          <PhoneOff />
        </button>
      )}
    </>
  );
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
  const working = jobs.filter(
    (j) => j.waits || ["waiting", "working", "after"].includes(j.state),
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
    <div
      ref={group}
      role="group"
      className="call"
      tabIndex={-1}
      aria-label={"Voice call with " + name}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || phase !== "asking") return;
        e.preventDefault();
        hangUp();
      }}
    >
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
            canPreview={open && !review}
            sampling={sample}
            changed={pickedVoice}
          />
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
          {route && (
            <CallWhere route={route} bot={bot} name={name} voice={voice} />
          )}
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
      {phase === "failed" && (
        <button type="button" className="wide" onClick={again}>
          Try again
        </button>
      )}
      {phase !== "asking" && controls}
      {phase === "asking" && notice && (
        <CallNotice rows={notice.rows} start={begin} cancel={hangUp} />
      )}
      {working.length > 0 && (
        <ul className="call-jobs" aria-label="Working on">
          {working.map((j) => (
            <li key={j.id} data-state={j.state}>
              {j.waits ? <Mail aria-hidden="true" /> : <i aria-hidden="true" />}
              <span>{worded(j)}</span>
              {j.asks && <small>needs your OK in the chat</small>}
              {j.waits && <small>not sent yet, check it in the chat</small>}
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
  const [owner, set] = useState<string>(),
    [problem, fail] = useState("");
  const on = owner === bot;
  const finish = useRef<() => void>(undefined),
    button = useRef<HTMLButtonElement>(null),
    write = useRef(add);
  write.current = add;
  useLayoutEffect(() => {
    if (!on) return;
    let gone = false,
      ending = false,
      pending = 0;
    let ear: Ear | undefined;
    // Each writing callback is paired with either text or a problem.
    const settled = () => {
      if (ending && !pending) set(undefined);
    };
    finish.current = () => {
      if (ending) return;
      ending = true;
      ear?.finish();
      ear?.mode("closed");
      settled();
    };
    listen(bot, {
      level: (x) => meter(button.current, x),
      hearing: () => {},
      writing: () => pending++,
      text: (words) => {
        if (words) write.current(words);
        pending--;
        settled();
      },
      problem: (message) => {
        fail(message);
        pending--;
        settled();
      },
      lost: () => {
        fail("The microphone was disconnected.");
        set(undefined);
      },
    }).then(
      (opened) => {
        if (gone || ending) opened.close();
        else ear = opened;
      },
      (error: Error) => {
        if (gone) return;
        fail(error.message);
        set(undefined);
      },
    );
    return () => {
      gone = true;
      finish.current = undefined;
      ear?.close();
    };
  }, [on, bot]);
  useEffect(() => set(undefined), [bot]);
  function toggle() {
    fail("");
    if (!on) set(bot);
    else finish.current?.();
  }
  return { on, problem, toggle, button };
}
