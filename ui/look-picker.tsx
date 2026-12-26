import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import type { Anchor } from "./bot-menu.tsx";
import { colorOf, Face, PortraitPicker } from "./avatar.tsx";
import { Palette } from "./palette.tsx";

export type Look = { avatar: number; color: string | null };
export const sameLook = (a: Look, b: Look) =>
  a.avatar === b.avatar &&
  (a.color ?? "").toLowerCase() === (b.color ?? "").toLowerCase();

// Left and right follow the order, and up and down go to the nearest one in
// the next line, whatever the lines hold at this width.
function steer(e: KeyboardEvent<HTMLElement>) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const from = e.target as HTMLElement;
  const group = from.closest('[role="group"]');
  if (!group || from.matches("input")) return;
  const all = [...group.querySelectorAll<HTMLElement>("button, input")];
  const at = all.indexOf(from);
  let next: HTMLElement | undefined;
  if (e.key === "ArrowRight") next = all[at + 1];
  else if (e.key === "ArrowLeft") next = all[at - 1];
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const down = e.key === "ArrowDown" ? 1 : -1;
    const here = from.getBoundingClientRect();
    const far = (el: HTMLElement) => {
      const { x, y } = el.getBoundingClientRect();
      return { across: Math.abs(x - here.x), along: (y - here.y) * down };
    };
    next = all
      .filter((el) => far(el).along > here.height / 2)
      .sort(
        (a, b) => far(a).along - far(b).along || far(a).across - far(b).across,
      )[0];
  } else return;
  e.preventDefault();
  next?.focus();
}

// A bot's avatar and color, from its menu. What is picked shows everywhere at
// once and is only kept with Save.
export function LookPicker({
  anchor,
  name,
  photo,
  before,
  look,
  busy,
  change,
  save,
  close,
}: {
  anchor: Anchor;
  name: string;
  photo?: string;
  before: Look;
  look: Look;
  // It is answering, and can't change until it is done.
  busy: boolean;
  change: (look: Look) => void;
  // Says what went wrong, if anything did.
  save: () => Promise<string | undefined>;
  close: () => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  const [saving, wait] = useState(false),
    [problem, say] = useState("");
  const changed = !sameLook(before, look);
  const latest = useRef({ changed, saving, close });
  latest.current = { changed, saving, close };
  useLayoutEffect(() => {
    const node = card.current!;
    node.showPopover();
    // Beside the list and level with its bot, so the names and faces it changes
    // stay in view. From anywhere else it opens where the menu was.
    const fit = () => {
      const row = anchor.source.isConnected && anchor.source;
      const beside =
        row && row.closest("aside.bots") && row.getBoundingClientRect();
      const place = (at: number, size: number, room: number) =>
        Math.max(6, Math.min(at, room - size - 6)) + "px";
      node.style.left = place(
        beside && beside.width ? beside.right + 14 : anchor.x,
        node.offsetWidth,
        innerWidth,
      );
      node.style.top = place(
        beside && beside.width ? beside.top : anchor.y,
        node.offsetHeight,
        innerHeight,
      );
    };
    fit();
    (
      node.querySelector<HTMLElement>('.portraits [aria-pressed="true"]') ??
      node.querySelector<HTMLElement>("button")
    )?.focus({ preventScroll: true });
    // Looking around the window with a new look on is the point, so only an
    // untouched card closes by itself.
    const outside = (e: Event) => {
      if (!e.composedPath().includes(node) && !latest.current.changed)
        latest.current.close();
    };
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || latest.current.saving)
        return;
      e.preventDefault();
      latest.current.close();
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", escape);
    window.addEventListener("resize", fit);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("resize", fit);
      const { activeElement: focus } = document;
      if (focus && focus !== document.body && !node.contains(focus)) return;
      if (anchor.source.isConnected)
        anchor.source.focus({ preventScroll: true });
    };
  }, []);
  // The same words don't hold for another look.
  useEffect(() => say(""), [look.avatar, look.color]);
  return (
    <div
      ref={card}
      className="bot-look"
      role="dialog"
      aria-label={"Avatar and color for " + name}
      popover="manual"
      onKeyDown={steer}
    >
      <div className="bot-look-now">
        <Face photo={photo} id={look.avatar} color={look.color} />
        <b>{name}</b>
      </div>
      <div className="looks">
        <PortraitPicker
          selected={look.avatar}
          color={look.color}
          update={(avatar) => change({ ...look, avatar })}
        />
        <Palette
          brief
          color={look.color}
          original={colorOf(look.avatar, null)}
          change={(color) => change({ ...look, color })}
        />
      </div>
      {photo && (
        <small>
          A photo covers this avatar on this device. Its color still shows.
        </small>
      )}
      {(problem || busy) && (
        <small role={problem ? "alert" : "status"}>
          {problem || "You can save once this bot finishes its reply."}
        </small>
      )}
      <div className="actions">
        <button
          type="button"
          disabled={!changed || saving}
          onClick={() => change(before)}
        >
          Reset
        </button>
        <button type="button" disabled={saving} onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          className="white"
          disabled={!changed || busy || saving}
          onClick={async () => {
            wait(true);
            say("");
            const wrong = await save();
            if (!card.current) return;
            wait(false);
            if (wrong) say(wrong);
          }}
        >
          Save
        </button>
      </div>
    </div>
  );
}
