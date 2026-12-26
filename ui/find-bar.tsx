import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useEscape } from "./escape.ts";
import { onward, paint, ranges, reveal } from "./find.ts";
import "./find-bar.css";

export type Found = {
  query: string;
  // The message being looked at, and which match in it. -1 is its last one.
  run: string;
  at: number;
  // A new search starts over, also with the same words.
  search: number;
};
// How long a message that just appeared may still change its layout.
const settling = 1500;
// A message is plain text for a moment before it is drawn.
const drawing = 400;

// The words someone searched for, once a result has been opened.
export function FindBar({
  found,
  runs,
  behind,
  go,
  close,
}: {
  found: Found;
  // Messages in this chat that may hold the words, oldest first.
  runs: string[];
  // Something else covers the chat and gets the keys.
  behind: boolean;
  go: (next: Found) => void;
  close: () => void;
}) {
  const { query, run, at } = found;
  // What the page shows for this message, or nothing before it is there.
  const [seen, see] = useState<{ run: string; total: number; at: number }>();
  const here = seen?.run === run ? seen : undefined;
  // Which way the person went on from the result, and the messages passed.
  const way = useRef<1 | -1>(undefined);
  const passed = useRef(new Set<string>());
  function step(by: 1 | -1) {
    if (!here?.total) return;
    way.current = by;
    passed.current.clear();
    go({ ...found, ...onward({ ...here, run }, by, runs) });
  }
  useLayoutEffect(() => {
    const until = performance.now() + settling;
    let missing = 0,
      frame = 0,
      moved = false,
      there = false;
    const show = (total: number, at: number) =>
      see((old) =>
        old?.run === run && old.total === total && old.at === at
          ? old
          : { run, total, at },
      );
    const place = () => {
      const turn = document.getElementById("turn-" + run);
      const pane = turn?.closest<HTMLElement>("article");
      if (!turn || !pane) return;
      there = true;
      const list = ranges(turn, query);
      const index = at < 0 ? list.length - 1 : Math.min(at, list.length - 1);
      const now = list[index];
      paint(list, now);
      // The words stay in the middle while the message takes its final shape,
      // unless the reader has moved on.
      if (now && !moved && performance.now() < until) reveal(now, pane);
      clearTimeout(missing);
      if (now) show(list.length, index);
      else missing = window.setTimeout(() => show(0, -1), drawing);
    };
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    const changes = new MutationObserver((list) => {
      const turn = document.getElementById("turn-" + run);
      const whole = turn?.closest(".round") ?? turn;
      if (!there || list.some(({ target }) => whole?.contains(target))) later();
    });
    changes.observe(document.querySelector("main")!, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    const stop = () => (moved = true);
    const inputs = ["wheel", "touchmove", "pointerdown", "keydown"];
    for (const x of inputs) addEventListener(x, stop, { passive: true });
    place();
    later();
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(missing);
      changes.disconnect();
      for (const x of inputs) removeEventListener(x, stop);
      paint([]);
    };
  }, [query, run, at]);
  // The words can also be in a file, a bot's name or the address of a link. A
  // result that was picked stays open then. On the way to the next match, a
  // message without one is passed by, each only once.
  useEffect(() => {
    if (!here || here.total) return;
    passed.current.add(run);
    const next =
      way.current && onward({ at: 0, total: 0, run }, way.current, runs);
    if (next && !passed.current.has(next.run)) go({ ...found, ...next });
    else close();
  }, [here]);
  useEscape(!!here?.total && !behind, close);
  useEffect(() => {
    if (behind) return;
    function again(e: KeyboardEvent) {
      if (
        e.key.toLowerCase() !== "g" ||
        !(e.metaKey || e.ctrlKey) ||
        e.altKey ||
        e.isComposing
      )
        return;
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    }
    window.addEventListener("keydown", again);
    return () => window.removeEventListener("keydown", again);
  });
  if (!here?.total) return null;
  const only = here.total < 2 && runs.length < 2;
  return (
    <div className="find-bar" role="group" aria-label={"Matches for " + query}>
      <q title={query}>{query}</q>
      <span role="status">
        {here.at + 1} of {here.total}
        {runs.length > 1 && <span className="sr-only"> in this message</span>}
      </span>
      <button
        type="button"
        aria-label="Previous match"
        title="Previous match (⇧⌘G)"
        disabled={only}
        onClick={() => step(-1)}
      >
        <ChevronUp />
      </button>
      <button
        type="button"
        aria-label="Next match"
        title="Next match (⌘G)"
        disabled={only}
        onClick={() => step(1)}
      >
        <ChevronDown />
      </button>
      <button
        type="button"
        aria-label="Close matches"
        title="Close"
        onClick={close}
      >
        <X />
      </button>
    </div>
  );
}
