// Where someone was, so the next start opens the same chat at the same line.
// Only ids and numbers are kept, never a word of what was said.
export type Place = { turn: string; offset: number; top: number };
export type Open = { bot: string } | { room: string };
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const chat = "anybot.open";
const line = "anybot.place.";
// Storage can be off, full or hold something else. Then it starts as if nothing
// had been kept.
const quietly = <T>(run: () => T) => {
  try {
    return run();
  } catch {}
};
const id = (value: unknown) =>
  typeof value === "string" && /^[\w-]{1,64}$/.test(value) ? value : "";

export function readOpen(value?: string | null): Open | undefined {
  const kept = quietly(() => JSON.parse(value ?? ""));
  const room = id(kept?.room),
    bot = id(kept?.bot);
  return room ? { room } : bot ? { bot } : undefined;
}
export function readPlace(value?: string | null): Place | undefined {
  const kept = quietly(() => JSON.parse(value ?? ""));
  return typeof kept?.turn === "string" &&
    /^turn-[\w-]{1,64}$/.test(kept.turn) &&
    Number.isInteger(kept.offset) &&
    Number.isFinite(kept.top)
    ? { turn: kept.turn, offset: kept.offset, top: kept.top }
    : undefined;
}

// A tab in a browser keeps its own chat. The window of the app has no older
// tab to ask, so it goes by what was open last.
export const lastOpen = () =>
  readOpen(quietly(() => sessionStorage.getItem(chat))) ??
  readOpen(quietly(() => localStorage.getItem(chat)));
export function keepOpen(open: Open) {
  const value = JSON.stringify(open);
  quietly(() => sessionStorage.setItem(chat, value));
  quietly(() => localStorage.setItem(chat, value));
}

export const lastPlace = (key: string, store?: Store) =>
  readPlace(quietly(() => (store ?? localStorage).getItem(line + key)));
// Scrolling reports many times a second. The last line is written once it
// rests, and at once when the window goes away.
const waiting = new Map<string, Place | undefined>();
let timer: ReturnType<typeof setTimeout> | undefined;
export function flushPlaces(store?: Store) {
  clearTimeout(timer);
  timer = undefined;
  for (const [key, place] of waiting)
    quietly(() =>
      place
        ? (store ?? localStorage).setItem(line + key, JSON.stringify(place))
        : (store ?? localStorage).removeItem(line + key),
    );
  waiting.clear();
}
export function keepPlace(key: string, place?: Place) {
  waiting.set(key, place);
  timer ??= setTimeout(flushPlaces, 250);
}
if (typeof window !== "undefined")
  window.addEventListener("pagehide", () => flushPlaces());
