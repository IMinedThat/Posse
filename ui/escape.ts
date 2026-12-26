import { useEffect, useRef } from "react";

// Whatever opened last closes first. Each open control adds itself on top, and
// one press of Escape reaches only the topmost one that has something to close.
type Layer = { close: () => boolean | void; from?: Element | null };
const layers: Layer[] = [];
export function dismiss(open: readonly Layer[]) {
  // False means it has nothing to close right now, so the next one is asked.
  for (const layer of open.toReversed())
    if (layer.close() !== false) return layer;
}
// Folds the innermost part someone opened, and says whether there was one.
export function folded(page: Element | null) {
  const open = [
    ...(page?.querySelectorAll<HTMLDetailsElement>(
      // One that was shown open belongs to its page.
      "details[open]:not([data-shown])",
    ) ?? []),
  ];
  const last =
    open.findLast((x) => x.contains(document.activeElement)) ?? open.at(-1);
  if (!last) return false;
  if (last.contains(document.activeElement))
    last.querySelector<HTMLElement>("summary")?.focus();
  last.open = false;
  return true;
}
function pressed(e: KeyboardEvent) {
  if (
    e.key !== "Escape" ||
    e.defaultPrevented ||
    e.isComposing ||
    // A menu closes itself.
    document.querySelector(":popover-open")
  )
    return;
  const layer = dismiss(layers);
  if (!layer) return;
  e.preventDefault();
  // The button that had focus can be gone. It goes back to where it was.
  requestAnimationFrame(() => {
    if (document.activeElement !== document.body) return;
    if (layer.from instanceof HTMLElement && layer.from.isConnected)
      layer.from.focus({ preventScroll: true });
  });
}
export function useEscape(open: boolean, close: () => boolean | void) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    const layer = {
      close: () => latest.current(),
      from: document.activeElement,
    };
    if (!layers.length) document.addEventListener("keydown", pressed);
    layers.push(layer);
    return () => {
      layers.splice(layers.indexOf(layer), 1);
      if (!layers.length) document.removeEventListener("keydown", pressed);
    };
  }, [open]);
}
