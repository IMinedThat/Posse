import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

// The line being read, kept as text rather than a scroll offset so it survives
// a new wrap, a remount and a bot switch. `top` is where it sat in the pane.
type Place = { turn: string; offset: number; top: number };

function locate(place: Place) {
  const turn = document.getElementById(place.turn);
  if (!turn) return;
  if (place.offset < 0) return turn;
  const walk = document.createTreeWalker(turn, NodeFilter.SHOW_TEXT);
  let left = place.offset;
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const { length } = node as Text;
    if (left < length) {
      const range = document.createRange();
      range.setStart(node, left);
      range.setEnd(node, left + 1);
      return range;
    }
    left -= length;
  }
  return turn;
}
function read(pane: HTMLElement): Place | undefined {
  const { top } = pane.getBoundingClientRect();
  // The header floats over the first lines of the pane.
  const edge = top + 60;
  for (const turn of pane.querySelectorAll<HTMLElement>(".turn")) {
    if (turn.getBoundingClientRect().bottom <= edge) continue;
    const place = {
      turn: turn.id,
      offset: -1,
      top: turn.getBoundingClientRect().top - top,
    };
    for (const text of turn.querySelectorAll<HTMLElement>(".mine, .reply")) {
      const box = text.getBoundingClientRect();
      if (box.bottom <= edge + 12) continue;
      const point = document.caretRangeFromPoint?.(
        box.left + 24,
        Math.max(edge + 8, box.top + 16),
      );
      const node = point?.startContainer;
      if (node?.nodeType !== Node.TEXT_NODE || !turn.contains(node)) break;
      const walk = document.createTreeWalker(turn, NodeFilter.SHOW_TEXT);
      let offset = point!.startOffset;
      for (let n = walk.nextNode(); n && n !== node; n = walk.nextNode())
        offset += (n as Text).length;
      const found = locate({ ...place, offset });
      if (found && !(found instanceof HTMLElement))
        return {
          ...place,
          offset,
          top: found.getBoundingClientRect().top - top,
        };
      break;
    }
    return place;
  }
}
function restore(pane: HTMLElement, place: Place) {
  const target = locate(place);
  if (!target) return false;
  pane.scrollTop +=
    target.getBoundingClientRect().top -
    pane.getBoundingClientRect().top -
    place.top;
  return true;
}

const sizeOf = (box: HTMLElement) => box.scrollHeight + "/" + box.clientHeight;
// What can scroll the thread by hand. Pressing Send or opening a card can't.
const inputs = ["wheel", "touchmove", "pointerdown", "keydown"];
const scrolls = (e: Event, box: HTMLElement) =>
  e instanceof KeyboardEvent
    ? /^(Page|Home|End|Arrow| )/.test(e.key) &&
      !(e.target as Element).closest?.("input, textarea, [contenteditable]")
    : e.type === "pointerdown"
      ? e.target === box // The scrollbar.
      : box.contains(e.target as Node);

// Only the reader moves the anchor. Taking a new one after each reflow would
// drift by a line whenever the wrap changes.
//
// At the end of a thread the latest reply stays with the composer. Anywhere
// else the line under the header holds still while panes, windows and other
// conversations change around it.
export function useReading(
  end: RefObject<HTMLDivElement | null>,
  key: string,
  { group, hold }: { group: boolean; hold: boolean },
) {
  const places = useRef(new Map<string, Place>());
  // Waiting for messages before returning to a saved line.
  const settling = useRef(false);
  const held = useRef(hold);
  held.current = hold;
  const [reading, stay] = useState(false);
  const away = useRef(false);
  away.current = reading;
  const [origin, leave] = useState<string>();
  const before = useRef<Place>(undefined);
  // Where this hook last put the pane. A scroll event that reports the same
  // position is our own. Any other one belongs to the reader, even mid-stream.
  const put = useRef(-1);
  const last = useRef(0);
  // The thread's size at that moment, and when the reader last scrolled it.
  const size = useRef("");
  const touched = useRef(-Infinity);
  function move(box: HTMLElement, saved?: Place) {
    if (saved) {
      if (!restore(box, saved)) return false;
    } else box.scrollTop = box.scrollHeight;
    put.current = last.current = box.scrollTop;
    size.current = sizeOf(box);
    return true;
  }
  useLayoutEffect(() => {
    const saved = places.current.get(key);
    const box = end.current?.parentElement;
    stay(!!saved);
    if (!saved || group || !box) return;
    settling.current = true;
    let timer = 0;
    // Messages arrive from the stream after the pane mounts.
    const observer = new MutationObserver(place);
    function stop() {
      observer.disconnect();
      clearTimeout(timer);
      settling.current = false;
    }
    function place() {
      if (move(box!, saved!)) stop();
    }
    observer.observe(box, { childList: true, subtree: true });
    timer = window.setTimeout(() => {
      stop();
      places.current.delete(key);
      stay(false);
    }, 4500);
    place();
    return stop;
  }, [key, group]);
  // Streamed text, late formatting, cards, pane and window sizes all reflow
  // the thread. Handle them in one place, before the next paint.
  useLayoutEffect(() => {
    const box = end.current?.parentElement;
    if (!box || group) return;
    const sizes = new ResizeObserver(() => {
      const saved = places.current.get(key);
      if (!saved && held.current) return;
      move(box, saved);
    });
    const watch = () => {
      for (const child of box.children) sizes.observe(child);
    };
    const added = new MutationObserver(watch);
    added.observe(box, { childList: true });
    sizes.observe(box);
    watch();
    const touch = (e: Event) => {
      if (scrolls(e, box)) touched.current = performance.now();
    };
    for (const x of inputs) addEventListener(x, touch, { passive: true });
    return () => {
      for (const x of inputs) removeEventListener(x, touch);
      added.disconnect();
      sizes.disconnect();
    };
  }, [key, group]);
  useEffect(() => {
    const box = end.current?.parentElement;
    if (box && !hold && !reading && !places.current.has(key)) move(box);
  }, [key, reading]);
  return {
    reading,
    // The message being read, which has to be in the pane to return to it.
    line: () => places.current.get(key)?.turn.replace(/^turn-/, ""),
    // The conversation to offer once a link has moved the reader into history,
    // or into another bot's chat, which may be too short to scroll.
    origin: reading || origin !== key ? origin : undefined,
    // Says whether the reader moved into earlier messages.
    scrolled(box: HTMLElement) {
      const { scrollTop } = box;
      const up = scrollTop < last.current;
      last.current = scrollTop;
      if (settling.current || Math.abs(scrollTop - put.current) < 1) return;
      // A thread that shrinks and grows again pulls the pane up by itself. The
      // new size is about to be handled above, so nobody has scrolled.
      if (
        up &&
        !held.current &&
        !places.current.has(key) &&
        sizeOf(box) !== size.current &&
        performance.now() - touched.current > 1000
      )
        return;
      put.current = -1;
      // Scrolling up means reading. Coming back only has to get close.
      const place =
        box.scrollHeight - scrollTop - box.clientHeight > (up ? 4 : 70)
          ? read(box)
          : undefined;
      if (place) places.current.set(key, place);
      else {
        places.current.delete(key);
        if (origin === key) leave(undefined);
      }
      stay(!!place);
      return !!place;
    },
    latest() {
      places.current.delete(key);
      leave(undefined);
      stay(false);
      const box = end.current?.parentElement;
      if (box) move(box);
    },
    forget: () => leave(undefined),
    // Keep the current line before a result or pin moves the reader.
    depart(target: string) {
      if (target !== key) places.current.delete(target);
      if (!origin) before.current = places.current.get(key);
      leave(origin ?? key);
      if (target !== key) return;
      setTimeout(() => {
        if (!away.current) leave(undefined);
      }, 6000);
    },
    // Return within this conversation. Another bot restores its own place.
    back() {
      const box = end.current?.parentElement;
      leave(undefined);
      if (before.current && box) {
        places.current.set(key, before.current);
        move(box, before.current);
      } else {
        places.current.delete(key);
        stay(false);
      }
    },
  };
}
