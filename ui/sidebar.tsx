import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { PanelLeft } from "lucide-react";
import { save, saved } from "./chat.tsx";
import {
  dragged,
  pressed,
  recalled,
  sizes,
  spoken,
  type List,
} from "./bot-list-size.ts";

const list = () => document.querySelector<HTMLElement>("aside.bots");
const roster = () => document.querySelector<HTMLElement>("aside.bots .roster");
const rows = "[data-placement], .room-row";

// The names, faces and hidden shapes are only styles. Nothing is taken out of
// the page, so rows, drafts and drags go on in all of them.
export function useBotList() {
  const [shape, set] = useState(() =>
    recalled(saved("rail"), saved("list-hidden"), saved("left-width")),
  );
  const now = useRef(shape);
  const place = useRef<{ row: Element; top: number }>(undefined);
  // Rows can be taller with names. The first one in view stays where it is.
  function hold() {
    const pane = roster();
    if (!pane) return;
    const { top } = pane.getBoundingClientRect();
    const row = [...pane.querySelectorAll(rows)].find(
      (r) => r.getBoundingClientRect().bottom > top + 1,
    );
    place.current = pane.scrollTop
      ? row && { row, top: row.getBoundingClientRect().top - top }
      : undefined;
  }
  // The width goes straight to the style. Drawing the whole window for every
  // pixel of a drag would be slow.
  function apply(width: number) {
    const root = list()?.closest("main");
    if (width) root?.style.setProperty("--left-width", width + "px");
    else root?.style.removeProperty("--left-width");
  }
  const frame = useRef(0);
  // Anything that measures the panes, such as the docked computer.
  function announce() {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      window.dispatchEvent(new Event("resize"));
    });
  }
  function change(next: List, keep = true) {
    const was = now.current;
    now.current = next;
    if (next.faces !== was.faces || next.hidden !== was.hidden) {
      hold();
      set(next);
    }
    if (next.width !== was.width) {
      apply(next.width);
      announce();
    }
    if (!keep) return;
    save("rail", String(next.faces));
    save("list-hidden", String(next.hidden));
    save("left-width", String(next.width));
  }
  useLayoutEffect(() => {
    apply(now.current.width);
    const pane = roster(),
      { row, top } = place.current ?? {};
    place.current = undefined;
    if (pane && row?.isConnected)
      pane.scrollTop +=
        row.getBoundingClientRect().top -
        pane.getBoundingClientRect().top -
        top!;
    announce();
    // Whoever was in the list when it went away can go on from its button.
    if (shape.hidden && list()?.contains(document.activeElement))
      document
        .querySelector<HTMLElement>(".show-list")
        ?.focus({ preventScroll: true });
  }, [shape.faces, shape.hidden]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return {
    faces: shape.faces,
    hidden: shape.hidden,
    now,
    change,
    fold: (faces: boolean) => change({ ...now.current, faces, hidden: false }),
    hide: (hidden: boolean) => change({ ...now.current, hidden }),
  };
}
export type BotList = ReturnType<typeof useBotList>;

// The edge between the list and the chat. It stays when the list is hidden, so
// it can be pulled out again from there.
export function ListEdge({ list: { now, change } }: { list: BotList }) {
  const [actual, measure] = useState(0);
  // The list as it was when a drag began, and what ends that drag.
  const from = useRef<List>(undefined);
  const stop = useRef<() => void>(undefined);
  useEffect(() => () => stop.current?.(), []);
  useLayoutEffect(() => {
    const pane = list();
    if (!pane) return;
    const observer = new ResizeObserver(() =>
      measure(Math.round(pane.getBoundingClientRect().width)),
    );
    observer.observe(pane);
    return () => observer.disconnect();
  }, []);
  const { hidden } = now.current;
  // A key can come before the last width was drawn, so it asks the page.
  const press = (key: string) =>
    pressed(
      now.current,
      key,
      Math.round(list()?.getBoundingClientRect().width ?? actual),
    );
  return (
    <div
      role="separator"
      aria-label="Bot list width"
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={sizes.max}
      aria-valuenow={hidden ? 0 : actual}
      aria-valuetext={spoken(now.current, actual)}
      className="divider left"
      tabIndex={0}
      title="Drag to resize · Double-click to reset"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        const before = (from.current = now.current);
        // The edge doesn't take the focus, so the key goes to the window.
        const escape = (key: globalThis.KeyboardEvent) => {
          if (key.key !== "Escape") return;
          key.preventDefault();
          key.stopPropagation();
          from.current = undefined;
          change(before);
          end();
        };
        const end = (stop.current = () => {
          window.removeEventListener("keydown", escape, true);
          stop.current = undefined;
        });
        window.addEventListener("keydown", escape, true);
      }}
      onPointerMove={(e) => {
        if (from.current) change(dragged(now.current, e.clientX), false);
      }}
      onLostPointerCapture={() => {
        if (from.current) change(now.current);
        from.current = undefined;
        stop.current?.();
      }}
      onDoubleClick={() => change(press("Home")!)}
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const next = press(e.key);
        if (!next) return;
        e.preventDefault();
        change(next);
      }}
    />
  );
}

// The way back while the list is hidden.
export function ShowList({ list, news }: { list: BotList; news: number }) {
  if (!list.hidden) return null;
  return (
    <button
      className="show-list"
      aria-label="Show bot list"
      aria-description={news ? news + " unread" : undefined}
      title="Show bot list"
      data-news={!!news || undefined}
      onClick={() => {
        list.hide(false);
        // This button is gone now, and that one hides the list again.
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLElement>("aside.bots .fold")
            ?.focus({ preventScroll: true }),
        );
      }}
    >
      <PanelLeft />
    </button>
  );
}

// Arrow keys walk through the list, across folders and group chats.
export function walk(e: KeyboardEvent<HTMLElement>) {
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
  if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>(rows)];
  const at = all.indexOf(e.target as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  const next =
    e.key === "Home"
      ? all[0]
      : e.key === "End"
        ? all.at(-1)
        : all[at + (e.key === "ArrowDown" ? 1 : -1)];
  next?.focus();
}

// A touch leaves no pointer behind, so nothing would ever close the preview.
const points = (e: Event) => (e as PointerEvent).pointerType !== "touch";

// What the main bot said last, under its name while someone points at it. The
// line is always there, so nothing moves. Its words are only in the page while
// they show.
export function Latest({ text }: { text: string }) {
  const line = useRef<HTMLElement>(null);
  const [state, set] = useState<"" | "in" | "out">("");
  useEffect(() => {
    const button = line.current!.closest("button")!;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over = button.matches(":hover");
    const look = () => {
      clearTimeout(timer);
      const on = over || button.matches(":focus-visible");
      set((was) => (on ? "in" : was && "out"));
      if (!on) timer = setTimeout(set, 220, "");
    };
    const enter = (e: Event) => {
      over = points(e);
      look();
    };
    const leave = () => {
      over = false;
      look();
    };
    button.addEventListener("pointerenter", enter);
    button.addEventListener("pointerleave", leave);
    button.addEventListener("focus", look);
    button.addEventListener("blur", look);
    look();
    return () => {
      clearTimeout(timer);
      button.removeEventListener("pointerenter", enter);
      button.removeEventListener("pointerleave", leave);
      button.removeEventListener("focus", look);
      button.removeEventListener("blur", look);
    };
  }, []);
  return (
    <em
      ref={line}
      className="latest"
      aria-hidden
      data-state={state || undefined}
    >
      {state && text}
    </em>
  );
}

export type About = { name: string; text: string; state?: boolean };
// Beside a face, once the list shows only those: whose it is and what is new.
export function Peek({
  on,
  about,
}: {
  on: boolean;
  about: (row: DOMStringMap) => About | undefined;
}) {
  const [at, set] = useState<{ row: HTMLElement; top: number; left: number }>();
  useEffect(() => {
    const pane = roster();
    if (!on || !pane) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let row: HTMLElement | undefined;
    let title: string | null = null;
    function away() {
      clearTimeout(timer);
      if (!row) return;
      if (title !== null) row.setAttribute("title", title);
      row.removeAttribute("aria-label");
      row = undefined;
      set(undefined);
    }
    const beside = (el: HTMLElement) => {
      const { top, right, height } = el.getBoundingClientRect();
      return { row: el, top: top + height / 2, left: right + 10 };
    };
    // The keyboard brings a face into view by scrolling, and its card goes
    // along. A face the pointer or the pane left behind loses it.
    function scroll() {
      if (!row) return;
      const at = beside(row),
        { top, bottom } = pane!.getBoundingClientRect();
      if (at.top < top || at.top > bottom || !row.matches(":hover, :focus"))
        away();
      else set(at);
    }
    function show(next: HTMLElement) {
      row = next;
      // The Mac's own tooltip would say the name a second time. It is also what
      // names a face to a screen reader.
      title = next.getAttribute("title");
      if (title !== null) {
        next.setAttribute("aria-label", title);
        next.removeAttribute("title");
      }
      set(beside(next));
    }
    function look(e: Event) {
      if (!points(e)) return;
      const next = (e.target as Element).closest<HTMLElement>(rows);
      if (next === (row ?? null)) return;
      if (e.type === "focusin" && !next?.matches(":focus-visible")) return;
      // From one face to the next there is nothing to wait for.
      const open = !!row;
      away();
      if (next) timer = setTimeout(show, open ? 0 : 130, next);
    }
    function leave(e: Event) {
      const to = (e as PointerEvent | FocusEvent).relatedTarget;
      if (!(to instanceof Element) || !to.closest(rows)) away();
    }
    const escape = (e: Event) => {
      if ((e as unknown as KeyboardEvent).key === "Escape") away();
    };
    const calm = { passive: true };
    pane.addEventListener("pointerover", look);
    pane.addEventListener("pointerout", leave);
    pane.addEventListener("focusin", look);
    pane.addEventListener("focusout", leave);
    pane.addEventListener("scroll", scroll, calm);
    // It opens the chat, a menu or a drag. All of them want this out of the way.
    pane.addEventListener("pointerdown", away);
    pane.addEventListener("contextmenu", away);
    pane.addEventListener("keydown", escape);
    window.addEventListener("blur", away);
    return () => {
      away();
      pane.removeEventListener("pointerover", look);
      pane.removeEventListener("pointerout", leave);
      pane.removeEventListener("focusin", look);
      pane.removeEventListener("focusout", leave);
      pane.removeEventListener("scroll", scroll);
      pane.removeEventListener("pointerdown", away);
      pane.removeEventListener("contextmenu", away);
      pane.removeEventListener("keydown", escape);
      window.removeEventListener("blur", away);
    };
  }, [on]);
  const words = on && at?.row.isConnected && about(at.row.dataset);
  if (!words) return null;
  return (
    <div
      className="peek"
      aria-hidden
      data-state={words.state || undefined}
      style={{ top: at!.top, left: at!.left }}
    >
      <b>{words.name}</b>
      <span>{words.text}</span>
    </div>
  );
}
