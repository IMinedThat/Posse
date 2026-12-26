import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useEscape } from "./escape.ts";
import {
  describe,
  grip,
  held,
  isArea,
  marked,
  nudge,
  pulled,
  smallest,
  type Grip,
  type Size,
  type Area,
  type Mark,
  type Spot,
} from "./point.ts";

export type Tool = "mark" | "cover";
const share = (area: Area) => ({
  left: area.x * 100 + "%",
  top: area.y * 100 + "%",
  width: area.w * 100 + "%",
  height: area.h * 100 + "%",
});
const cursors: Record<string, string> = {
  "1,0": "ew-resize",
  "0,1": "ns-resize",
  "1,1": "nwse-resize",
  "1,-1": "nesw-resize",
};
const cursorOf = (by?: Grip) =>
  !by
    ? ""
    : (cursors[`${by.x},${by.y}`] ?? cursors[`${-by.x || 0},${-by.y || 0}`]);
// The still picture. Press or drag on it, or use the arrow keys. The edges of
// an area can be moved until it fits.
export function PointStage({
  source,
  image,
  tool,
  mark,
  covers,
  bright,
  scope,
  setMark,
  cover,
  pressed,
  drawing,
  write,
  loaded,
  failed,
}: {
  source: string;
  image: React.RefObject<HTMLImageElement | null>;
  tool: Tool;
  mark?: Mark;
  covers: Area[];
  // The part that goes along. The rest is dimmed.
  bright?: Area;
  // What happens to that part, in a few words right on it.
  scope?: string;
  // By hand means with the pointer, which leaves the keyboard free to ask.
  setMark: (mark: Mark, byHand: boolean) => void;
  cover: (area: Area) => void;
  // A press has begun, or it was taken back.
  pressed?: (on: boolean) => void;
  // Someone is dragging, so nothing should lie over the picture.
  drawing: (on: boolean) => void;
  // Typing on the picture writes the question.
  write: () => void;
  loaded: () => void;
  failed: () => void;
}) {
  const start = useRef<{ at: Spot; by?: Grip; moved?: boolean }>(undefined);
  const whole = useRef<HTMLDivElement>(null);
  const size = (): Size => ({
    w: whole.current!.offsetWidth,
    h: whole.current!.offsetHeight,
  });
  const [drag, pull] = useState<Area>();
  // Where the next cover goes when it is placed with the keys.
  const [draft, sketch] = useState<Mark>();
  const cursor = tool === "cover" ? draft : mark;
  function spot(e: PointerEvent<HTMLElement>): Spot {
    const box = e.currentTarget.getBoundingClientRect();
    const share = (value: number) => Math.max(0, Math.min(1, value));
    return {
      x: share((e.clientX - box.left) / box.width),
      y: share((e.clientY - box.top) / box.height),
    };
  }
  function keyboard(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey) return;
    if (e.key === "Enter" && tool === "cover" && draft && isArea(draft)) {
      e.preventDefault();
      cover(draft);
      sketch(undefined);
      return;
    }
    // The key itself still lands in the box that gets the focus.
    if (
      tool === "mark" &&
      !e.altKey &&
      (e.key === "Enter" || (e.key.length === 1 && e.key !== " "))
    ) {
      if (e.key === "Enter") e.preventDefault();
      write();
      return;
    }
    const next = nudge(cursor, e.key, e.shiftKey, e.altKey, size());
    if (!next) return;
    e.preventDefault();
    if (tool === "cover") sketch(next);
    else setMark(next, false);
  }
  function stop() {
    start.current = undefined;
    pull(undefined);
    drawing(false);
  }
  function giveUp() {
    if (!start.current) return;
    stop();
    pressed?.(false);
  }
  // The first Escape takes back what is being drawn and nothing else.
  useEscape(!!drag, giveUp);
  // What the hand draws from where it started to here.
  function drawn(to: Spot): Mark {
    const { at, by } = start.current!;
    return by && mark && isArea(mark)
      ? pulled(mark, by, at, to, size())
      : marked(at, to, size());
  }
  const shown = tool === "mark" ? (drag ?? mark) : mark;
  return (
    <div
      ref={whole}
      className="point-stage"
      data-tool={tool}
      tabIndex={0}
      role="group"
      aria-roledescription="picture to point at"
      aria-label={
        tool === "mark"
          ? "Point at something. Arrow keys move the mark, Shift and arrows make it an area, Option makes smaller steps. Type to ask."
          : "Cover something. Arrow keys place a cover, Shift and arrows size it, Enter applies it."
      }
      onKeyDown={keyboard}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (e.button || !e.isPrimary) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const at = spot(e);
        const by = tool === "mark" ? grip(mark, at, size()) : undefined;
        start.current = { at, by };
        sketch(undefined);
        pressed?.(true);
      }}
      onPointerMove={(e) => {
        const at = spot(e),
          from = start.current;
        if (!from) {
          e.currentTarget.style.cursor =
            tool === "mark" ? cursorOf(grip(mark, at, size())) : "";
          return;
        }
        if (!from.moved && held(from.at, at, size())) return;
        from.moved = true;
        const next = drawn(at);
        pull(isArea(next) ? next : undefined);
        drawing(true);
      }}
      onPointerUp={(e) => {
        const from = start.current;
        if (!from) return;
        const next = from.moved ? drawn(spot(e)) : from.at;
        stop();
        // A press on an edge that didn't move it changes nothing.
        if (from.by && !from.moved) return;
        if (tool === "mark") setMark(next, true);
        else if (isArea(next)) cover(next);
      }}
      onPointerCancel={giveUp}
    >
      {/* Without a picture the real screen shows through. */}
      {source ? (
        <img
          ref={image}
          src={source}
          alt="Still picture to point at"
          draggable={false}
          onLoad={loaded}
          onError={failed}
        />
      ) : (
        <div className="point-clear" />
      )}
      {bright && !drag && (
        <i
          className="point-bright"
          // Above the part, or inside it when it reaches the top.
          data-inside={
            bright.y * (whole.current?.offsetHeight ?? 0) < 60 || undefined
          }
          // Reads towards the middle where the edge of the screen is close.
          data-end={
            bright.x * (whole.current?.offsetWidth ?? 0) >
              (whole.current?.offsetWidth ?? 0) - 260 || undefined
          }
          style={share(bright)}
        >
          {scope && <b>{scope}</b>}
        </i>
      )}
      {covers.map((area, i) => (
        <i key={i} className="point-cover" style={share(area)} />
      ))}
      {tool === "cover" && (drag || draft) && (
        <i
          className="point-cover point-cover-draft"
          style={share(
            drag ??
              (isArea(draft!) ? draft : { ...draft!, ...smallest(size()) }),
          )}
        />
      )}
      {shown &&
        (isArea(shown) ? (
          <i className="point-area" style={share(shown)} />
        ) : (
          <i
            className="point-ring"
            style={{ left: shown.x * 100 + "%", top: shown.y * 100 + "%" }}
          />
        ))}
      <span className="point-said" role="status">
        {tool === "cover" && draft
          ? "Cover: " + describe(draft)
          : describe(mark)}
      </span>
    </div>
  );
}
