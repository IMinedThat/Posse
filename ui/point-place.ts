import {
  cut,
  everything,
  isArea,
  type Area,
  type Mark,
  type Size,
} from "./point.ts";

// What goes along, as a share of the picture. Taken from the very pixels that
// are cut out, so the bright part on screen is never smaller than what is sent.
export function goes(
  mark: Mark,
  width: number,
  height: number,
  whole = false,
): Area {
  if (!width || !height) return everything;
  const part = cut(mark, width, height, whole);
  return {
    x: part.x / width,
    y: part.y / height,
    w: part.w / width,
    h: part.h / height,
  };
}
const within = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(value, high));

// What stays free along each side, such as the menu bar and the Dock.
export type Edges = {
  top: number;
  right: number;
  bottom: number;
  left: number;
};
const none: Edges = { top: 0, right: 0, bottom: 0, left: 0 };
export type Side = "below" | "above" | "right" | "left" | "bottom" | "top";
export type Place = { x: number; y: number; side: Side };

// Where the question goes: next to what was marked and never on top of it, as
// long as there is room. Everything is in pixels of the space around the
// picture. It stays on the side it is on (`before`) while it fits there, so an
// answer that grows doesn't throw it across the screen.
export function beside(
  mark: Mark | undefined,
  picture: Area,
  box: Size,
  room: Size,
  {
    edges = none,
    before,
    gap = 12,
  }: { edges?: Edges; before?: Side; gap?: number } = {},
): Place {
  const low = { x: edges.left, y: edges.top };
  const high = {
    x: Math.max(low.x, room.w - edges.right - box.w),
    y: Math.max(low.y, room.h - edges.bottom - box.h),
  };
  const bottom: Place = {
    x: within((low.x + room.w - edges.right - box.w) / 2, low.x, high.x),
    y: high.y,
    side: "bottom",
  };
  if (!mark) return bottom;
  const ring = 20;
  const x = picture.x + mark.x * picture.w,
    y = picture.y + mark.y * picture.h;
  const at = isArea(mark)
    ? { x, y, w: mark.w * picture.w, h: mark.h * picture.h }
    : { x: x - ring, y: y - ring, w: ring * 2, h: ring * 2 };
  const across = within(at.x + at.w / 2 - box.w / 2, low.x, high.x),
    down = within(at.y + at.h / 2 - box.h / 2, low.y, high.y);
  const places: Place[] = [
    { x: across, y: at.y + at.h + gap, side: "below" },
    { x: across, y: at.y - gap - box.h, side: "above" },
    { x: at.x + at.w + gap, y: down, side: "right" },
    { x: at.x - gap - box.w, y: down, side: "left" },
  ];
  const fits = (p: Place) =>
    p.x >= low.x && p.y >= low.y && p.x <= high.x && p.y <= high.y;
  const free =
    places.find((p) => p.side === before && fits(p)) ?? places.find(fits);
  if (free) return free;
  // No room anywhere: where it covers the least of what was marked.
  const covers = (p: Place) =>
    Math.max(0, Math.min(p.x + box.w, at.x + at.w) - Math.max(p.x, at.x)) *
    Math.max(0, Math.min(p.y + box.h, at.y + at.h) - Math.max(p.y, at.y));
  return [
    bottom,
    { ...bottom, y: low.y, side: "top" as const },
    ...places.map((p) => ({
      ...p,
      x: within(p.x, low.x, high.x),
      y: within(p.y, low.y, high.y),
    })),
  ].reduce((best, p) =>
    // It leaves its usual place only for one that is clearly better.
    covers(p) < covers(best) * (best === bottom ? 0.6 : 1) ? p : best,
  );
}
// Where the name of an outlined thing goes: above it, below it, or just inside
// when it fills the screen.
export function tagged(at: Area, tag: Size, room: Size, edges = none, gap = 6) {
  const low = edges.top + gap,
    high = room.h - edges.bottom - gap - tag.h;
  const above = at.y - gap - tag.h,
    below = at.y + at.h + gap;
  return {
    x: within(
      at.x,
      edges.left + gap,
      Math.max(edges.left + gap, room.w - edges.right - gap - tag.w),
    ),
    y:
      above >= low && above <= high
        ? above
        : below >= low && below <= high
          ? below
          : within(at.y + gap, low, Math.max(low, high)),
  };
}
