// Where someone pointed in a picture, and what of the picture goes along.
// Everything is a share of the picture, from 0 to 1, so it holds at any size.
export type Spot = { x: number; y: number };
export type Area = Spot & { w: number; h: number };
export type Mark = Spot | Area;
export const isArea = (mark: Mark): mark is Area => "w" in mark;

const bound = (value: number, low = 0, high = 1) =>
  Math.max(low, Math.min(high, value));
export type Size = { w: number; h: number };
export const everything: Area = { x: 0, y: 0, w: 1, h: 1 };
// All of these are pixels on the screen, because that is what a hand and an eye
// go by. A share of the picture would be coarse on a large screen.
const steady = 5; // A press may shake this much.
const thin = 8; // Anything flatter was a line, not a box.
const line = 24;
const reach = 9; // How close to an edge a press takes hold of it.
export const smallest = (size: Size): Size => ({
  w: Math.min(1, line / size.w),
  h: Math.min(1, line / size.h),
});

export function between(a: Spot, b: Spot): Area {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  };
}
export const held = (from: Spot, to: Spot, size: Size) =>
  Math.abs(from.x - to.x) * size.w < steady &&
  Math.abs(from.y - to.y) * size.h < steady;
// A press marks a spot, a drag marks an area. A hand that shook a little while
// pressing still meant the spot. A line drawn through or under words becomes a
// strip around it. Everything else is exactly what was drawn.
export function marked(from: Spot, to: Spot, size: Size): Mark {
  if (held(from, to, size)) return from;
  const area = between(from, to);
  const strip = (at: number, long: number, all: number) => {
    if (long * all >= thin) return [at, long];
    const wide = Math.min(1, line / all);
    return [bound(at + long / 2 - wide / 2, 0, 1 - wide), wide];
  };
  const [x, w] = strip(area.x, area.w, size.w),
    [y, h] = strip(area.y, area.h, size.h);
  return { x, y, w, h };
}
// The edge or corner of an area that a press takes hold of. Zero is neither.
export type Grip = { x: -1 | 0 | 1; y: -1 | 0 | 1 };
export function grip(
  mark: Mark | undefined,
  at: Spot,
  size: Size,
): Grip | undefined {
  if (!mark || !isArea(mark) || (mark.w === 1 && mark.h === 1)) return;
  const side = (value: number, start: number, long: number) => {
    // A small area keeps some room inside to draw a new one.
    const inner = Math.min(reach, long / 4);
    const before = value - start,
      after = start + long - value;
    if (before < -reach || after < -reach) return;
    return before <= inner && before <= after ? -1 : after <= inner ? 1 : 0;
  };
  const x = side(at.x * size.w, mark.x * size.w, mark.w * size.w),
    y = side(at.y * size.h, mark.y * size.h, mark.h * size.h);
  if (x === undefined || y === undefined || (!x && !y)) return;
  return { x, y };
}
// The same area with that edge moved as far as the pointer did.
export function pulled(
  area: Area,
  by: Grip,
  from: Spot,
  to: Spot,
  size: Size,
): Area {
  const side = (
    at: number,
    long: number,
    which: number,
    far: number,
    all: number,
  ) => {
    const one = bound(at + (which === -1 ? far : 0)),
      two = bound(at + long + (which === 1 ? far : 0));
    const wide = Math.max(Math.abs(two - one), Math.min(1, thin / all));
    return [Math.min(one, two, 1 - wide), wide];
  };
  const [x, w] = side(area.x, area.w, by.x, to.x - from.x, size.w),
    [y, h] = side(area.y, area.h, by.y, to.y - from.y, size.h);
  return { x, y, w, h };
}
const steps: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
// Arrows move the mark. With Shift they stretch it from its corner. Fine steps
// are two pixels.
export function nudge(
  mark: Mark | undefined,
  key: string,
  stretch: boolean,
  fine: boolean,
  size: Size,
): Mark | undefined {
  const by = steps[key];
  if (!by) return;
  if (!mark) return { x: 0.5, y: 0.5 };
  const step = fine ? 2 : line;
  const dx = (by[0] * step) / size.w,
    dy = (by[1] * step) / size.h;
  if (stretch) {
    const least = smallest(size);
    const area = isArea(mark) ? mark : { ...mark, ...least };
    const x = Math.min(area.x, 1 - least.w),
      y = Math.min(area.y, 1 - least.h);
    return {
      x,
      y,
      w: bound(area.w + dx, Math.min(least.w, area.w), 1 - x),
      h: bound(area.h + dy, Math.min(least.h, area.h), 1 - y),
    };
  }
  return isArea(mark)
    ? {
        ...mark,
        x: bound(mark.x + dx, 0, 1 - mark.w),
        y: bound(mark.y + dy, 0, 1 - mark.h),
      }
    : { x: bound(mark.x + dx), y: bound(mark.y + dy) };
}
export function describe(mark?: Mark) {
  if (!mark) return "Nothing marked yet";
  const percent = (value: number) => Math.round(value * 100) + "%";
  if (!isArea(mark))
    return `Spot ${percent(mark.x)} across, ${percent(mark.y)} down`;
  if (mark.w === 1 && mark.h === 1) return "The whole picture";
  return `Area ${percent(mark.x)} across, ${percent(mark.y)} down, ${percent(mark.w)} wide, ${percent(mark.h)} high`;
}
// The part of the picture that goes along, in its own pixels. Rounded inwards,
// so nothing beside an area someone drew can slip in at its edge.
export function cut(mark: Mark, width: number, height: number, whole = false) {
  let area = everything;
  if (!whole) {
    if (isArea(mark)) area = mark;
    else {
      // Enough around a spot to tell what it belongs to.
      const w = bound(720 / width, 0.3, 1),
        h = bound(480 / height, 0.3, 1);
      area = {
        x: bound(mark.x - w / 2, 0, 1 - w),
        y: bound(mark.y - h / 2, 0, 1 - h),
        w,
        h,
      };
    }
  }
  // Shares that came from a division can miss a whole pixel by a hair.
  const x = Math.max(0, Math.ceil(area.x * width - 1e-6)),
    y = Math.max(0, Math.ceil(area.y * height - 1e-6));
  return {
    x,
    y,
    w: Math.max(1, Math.floor((area.x + area.w) * width + 1e-6) - x),
    h: Math.max(1, Math.floor((area.y + area.h) * height + 1e-6) - y),
  };
}
export function shrink(width: number, height: number, longest = 2048) {
  const by = Math.min(1, longest / Math.max(width, height));
  return {
    w: Math.max(1, Math.round(width * by)),
    h: Math.max(1, Math.round(height * by)),
  };
}
// The exact words that are sent. Only a mark that is in the picture is named.
export function wording(question: string, mark: Mark, whole: boolean) {
  const ring = !isArea(mark)
    ? "The ring in the picture marks what I mean."
    : whole && (mark.w < 1 || mark.h < 1)
      ? "The frame in the picture marks what I mean."
      : "";
  return [question.trim() || "What is this?", ring]
    .filter(Boolean)
    .join("\n\n");
}
export const longestQuestion = 3900;

// Draws what will be sent into a new picture. Covered parts are painted over in
// it, so what was below them is not in the file. Neither are its details, such
// as where a photo was taken.
export async function picture(
  source: HTMLImageElement,
  mark: Mark,
  covers: Area[],
  whole: boolean,
) {
  const width = source.naturalWidth,
    height = source.naturalHeight;
  const from = cut(mark, width, height, whole),
    to = shrink(from.w, from.h);
  const canvas = document.createElement("canvas");
  canvas.width = to.w;
  canvas.height = to.h;
  const pen = canvas.getContext("2d")!;
  // A see-through picture would otherwise hide dark text on black.
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, to.w, to.h);
  // Small words have to stay readable when a large screen is made smaller.
  pen.imageSmoothingQuality = "high";
  pen.drawImage(source, from.x, from.y, from.w, from.h, 0, 0, to.w, to.h);
  const by = to.w / from.w,
    vertical = to.h / from.h;
  const place = (area: Area) =>
    [
      Math.floor((area.x * width - from.x) * by),
      Math.floor((area.y * height - from.y) * vertical),
      Math.ceil(area.w * width * by) + 1,
      Math.ceil(area.h * height * vertical) + 1,
    ] as const;
  pen.fillStyle = "#111";
  for (const area of covers) pen.fillRect(...place(area));
  const size = Math.max(3, Math.min(to.w, to.h) / 90);
  if (!isArea(mark) || (whole && (mark.w < 1 || mark.h < 1)))
    // Two lines, so the mark shows on light and on dark.
    for (const [line, color] of [
      [size * 2, "#fff"],
      [size, "#e0245e"],
    ] as const) {
      pen.lineWidth = line;
      pen.strokeStyle = color;
      pen.beginPath();
      if (isArea(mark)) pen.rect(...place(mark));
      else
        pen.arc(
          (mark.x * width - from.x) * by,
          (mark.y * height - from.y) * vertical,
          size * 7,
          0,
          Math.PI * 2,
        );
      pen.stroke();
    }
  const save = (type: string, quality?: number) =>
    new Promise<Blob | null>((done) => canvas.toBlob(done, type, quality));
  let data = await save("image/png");
  // The controller takes up to 8 MB.
  if (data && data.size > 6_000_000) data = await save("image/jpeg", 0.88);
  if (!data) throw Error("Couldn’t prepare this picture.");
  return new File(
    [data],
    data.type === "image/png" ? "pointed-at.png" : "pointed-at.jpg",
    { type: data.type },
  );
}
