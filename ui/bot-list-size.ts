// How wide the bot list is and what it shows. Three shapes: names and messages,
// only faces, or nothing. The numbers match sidebar.css.
export const sizes = { min: 208, max: 400, usual: 280, faces: 88 };
// `width` is what the person chose for the names, and 0 until they did. It is
// kept while only faces show, so the names come back as wide as they were.
export type List = { faces: boolean; hidden: boolean; width: number };

const fit = (n: number) =>
  Math.round(Math.max(sizes.min, Math.min(sizes.max, n)));

// What was kept in this window's storage, which anything can have written to.
export const recalled = (
  rail: string | null,
  hidden: string | null,
  width: string | null,
): List => {
  const n = Number(width);
  return {
    faces: rail === "true",
    hidden: hidden === "true",
    width: Number.isFinite(n) && n > 0 ? fit(n) : 0,
  };
};

// Where the edge is, dragged to `x`. It snaps halfway between two shapes.
export function dragged(list: List, x: number): List {
  if (x < sizes.faces / 2) return { ...list, hidden: true };
  if (x < (sizes.faces + sizes.min) / 2)
    return { ...list, hidden: false, faces: true };
  return { hidden: false, faces: false, width: fit(x) };
}

const step = 12;
// The same with the keyboard, from an edge that shows `actual` pixels.
export function pressed(list: List, key: string, actual: number) {
  const { faces, hidden } = list;
  switch (key) {
    case "ArrowRight":
      if (hidden) return { ...list, hidden: false };
      if (faces) return { ...list, faces: false };
      return { ...list, width: fit(actual + step) };
    case "ArrowLeft":
      if (hidden) return list;
      if (faces) return { ...list, hidden: true };
      return actual <= sizes.min
        ? { ...list, faces: true }
        : { ...list, width: fit(actual - step) };
    case "Enter":
      return hidden ? { ...list, hidden: false } : { ...list, faces: !faces };
    case "Home":
      return { faces: false, hidden: false, width: 0 };
    case "End":
      return { faces: false, hidden: false, width: sizes.max };
  }
}
export const spoken = ({ faces, hidden }: List, actual: number) =>
  hidden ? "Hidden" : faces ? "Only faces" : `Names, ${actual} pixels wide`;
