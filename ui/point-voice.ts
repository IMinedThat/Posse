import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { listen, type Ear } from "./voice.ts";

type Session = {
  ear?: Ear;
  // Pieces that are being written down.
  writing: number;
  ending?: boolean;
  timer?: ReturnType<typeof setTimeout>;
};
// Says a question out loud. Stopping only stops: the last words arrive in the
// box to be read, and nothing here can send them.
export function useSpokenQuestion(bot: string, add: (words: string) => void) {
  const [state, set] = useState<"off" | "opening" | "listening" | "writing">(
    "off",
  );
  const [problem, fail] = useState("");
  // Words that were heard and not looked at yet.
  const [fresh, look] = useState(false);
  const landed = useRef(-Infinity);
  const button = useRef<HTMLButtonElement>(null);
  const now = useRef<Session>(undefined);
  const write = useRef(add);
  write.current = add;

  // Turns the microphone off at once and drops what was only half said.
  function cancel() {
    const mine = now.current;
    now.current = undefined;
    if (!mine) return;
    clearTimeout(mine.timer);
    mine.ear?.close();
    button.current?.style.removeProperty("--level");
    set("off");
  }
  const settled = (mine: Session) => {
    if (!mine.ending || mine.writing) return;
    landed.current = performance.now();
    cancel();
  };
  function start() {
    const mine: Session = { writing: 0 };
    now.current = mine;
    fail("");
    look(false);
    set("opening");
    const current = () => now.current === mine;
    const written = () => {
      mine.writing = Math.max(0, mine.writing - 1);
      settled(mine);
    };
    listen(bot, {
      level: (value) =>
        current() &&
        button.current?.style.setProperty("--level", value.toFixed(2)),
      hearing: () => {},
      writing: () => void mine.writing++,
      text: (words) => {
        if (!current()) return;
        if (words) {
          write.current(words);
          landed.current = performance.now();
          look(true);
        }
        written();
      },
      problem: (why) => {
        if (!current()) return;
        fail(why);
        written();
      },
      lost: () => {
        if (!current()) return;
        fail("The microphone was disconnected.");
        cancel();
      },
    }).then(
      (ear) => {
        // Stopped before the microphone was even open.
        if (!current()) return ear.close();
        mine.ear = ear;
        set("listening");
      },
      (error: Error) => {
        if (!current()) return;
        fail(error.message);
        cancel();
      },
    );
  }
  function finish() {
    const mine = now.current;
    if (!mine || mine.ending) return;
    if (!mine.ear) return cancel();
    mine.ending = true;
    set("writing");
    mine.ear.finish();
    // From here on nothing more is heard, only written down.
    mine.ear.mode("closed");
    mine.timer = setTimeout(() => {
      fail("The last words didn’t arrive. Say them again or type them.");
      cancel();
    }, 9000);
    settled(mine);
  }
  // Counted from when the words are there to read, however busy the Mac is.
  useLayoutEffect(() => {
    if (landed.current > 0) landed.current = performance.now();
  }, [state, fresh]);
  useEffect(() => cancel, [bot]);
  return {
    state,
    on: state !== "off",
    problem,
    button,
    fresh: fresh && state === "off",
    seen: () => look(false),
    // Someone who presses Return twice to stop hasn't read the words yet.
    unread: () => performance.now() - landed.current < 500,
    toggle: () => (now.current ? finish() : start()),
    cancel,
  };
}
