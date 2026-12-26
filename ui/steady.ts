import { useEffect, useRef, useState } from "react";

// A press on a button takes the focus from the box someone was in, and only
// counts once they let go. Whatever that box has to say or to draw waits until
// then. Otherwise the button could move away from under their finger.
let pressed = false;
const waiting = new Set<() => void>();
// The click itself comes right after they let go, so it goes first.
const release = () =>
  setTimeout(() => {
    pressed = false;
    const now = [...waiting];
    waiting.clear();
    for (const work of now) work();
  });
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", () => (pressed = true), true);
  for (const end of ["pointerup", "pointercancel"])
    document.addEventListener(end, release, true);
  window.addEventListener("blur", release);
}
export const isPressed = () => pressed;
export function afterPress(work: () => void) {
  if (pressed) waiting.add(work);
  else work();
}
// The same value, but never a new one while something is being pressed.
export function useSteady<T>(value: T) {
  const kept = useRef(value);
  const [, again] = useState(0);
  if (!pressed) kept.current = value;
  useEffect(() => {
    if (!pressed) return;
    const look = () => again((n) => n + 1);
    waiting.add(look);
    return () => void waiting.delete(look);
  });
  return kept.current;
}
