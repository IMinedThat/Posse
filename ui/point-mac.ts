import { native } from "./alerts.ts";
import type { Pointed } from "./point-context.tsx";
import type { Edges } from "./point-place.ts";
import type { Turn } from "./point-reply.tsx";
import type { Area, Spot } from "./point.ts";

// What can change in the chat while someone points.
export type State = {
  blocked?: string;
  // How much still fits in the message box.
  remaining?: number;
  full?: boolean;
};
// What the layer over the screen needs to know about the chat it asks in.
export type Setup = State & {
  bot: string;
  name: string;
  color?: string;
  local: boolean;
  listens: boolean;
  billed: boolean;
  // The answer can be shown on the layer.
  answers: boolean;
  // An answer can be stopped from there.
  stops: boolean;
  // Words that were typed and not sent the last time.
  words: string;
  light: boolean;
};
// What the layer and Posse's own window tell each other. Messages are always
// sent by the chat itself, so there is one way out and not two.
export type Word =
  | { kind: "ready" }
  | { kind: "ask"; id: string; text: string; files: string[] }
  | { kind: "asked"; id: string; sent: boolean }
  | ({ kind: "state"; turn?: Turn } & State)
  | { kind: "stop" }
  | { kind: "words"; text: string }
  | { kind: "edges"; edges: Edges }
  | { kind: "add"; picture: string; text: string; what?: Pointed }
  | { kind: "other" }
  // macOS let nobody take the picture. Posse's own window can help with that.
  | { kind: "refused" }
  | { kind: "closed" };
export type Room = "screen" | "bar" | "still";
export type Access = "on" | "off" | "unavailable";
// What is under the pointer. Without `exact` only windows can be told apart.
export type Under = {
  app: number;
  owner: string;
  name: string;
  kind: string;
  secure: boolean;
  window: boolean;
  exact: boolean;
  area: Area;
};

// What src-tauri/src/point.rs says when macOS gives no picture.
export const refusal = (words: string) =>
  words.startsWith("macOS didn’t let Posse see the screen");

const call = <T>(command: string, args?: Record<string, unknown>) => {
  const mac = native();
  return mac
    ? mac.invoke<T>(command, args)
    : Promise.reject(Error("Not in the Mac app"));
};
// An older window doesn't know these yet, and a browser never does.
export const access = (ask = false) =>
  call<Access>("point_access", { ask }).catch((): Access => "unavailable");
export const settings = () => call("point_settings").catch(() => {});
export const open = (setup: Setup) => call<void>("point_open", { setup });
export const room = (room: Room) => call<void>("point_room", { room });
export const still = () => call<string>("point_still");
export const under = (at: Spot) => call<Under | null>("point_under", { ...at });
export const secrets = (area: Area) =>
  call<Area[]>("point_private", { ...area }).catch((): Area[] => []);
export const icon = (app: number) =>
  call<string | null>("point_icon", { app }).catch(() => null);
export const exact = (ask = false) =>
  call<boolean>("point_exact", { ask }).catch(() => false);
export const shut = () => call("point_close").catch(() => {});
export const tell = (message: Word) =>
  call("point_tell", { message }).catch(() => {});
export function hear(listen: (word: Word) => void) {
  const heard = (e: Event) => listen((e as CustomEvent<Word>).detail);
  window.addEventListener("posse-point", heard);
  return () => window.removeEventListener("posse-point", heard);
}
