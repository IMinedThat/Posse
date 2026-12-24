import { eyeColor } from "./contrast.ts";
import type { Feeling, Signal } from "./presence.ts";
import { act, ease, type Mood, rest } from "./motion.ts";
import { Check, Monitor } from "lucide-react";
import { BloubBot, type BotExpression, type ShapeId } from "@meowsora/bloub";
import {
  type ComponentType,
  type CSSProperties,
  type RefObject,
  createContext,
  memo,
  useContext,
  useEffect,
  useRef,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";

export const colors = [
  "#ff792f",
  "#ff792f",
  "#508dfc",
  "#fcae46",
  "#9d84ed",
  "#fa7250",
  "#79bdac",
  "#ffb04e",
  "#e8928a",
  "#bb8763",
];
const shapes = [
  "droplet",
  "pebble",
  "cloud",
  "circle",
  "circle",
  "circle",
  "ghost",
  "triangle",
  "squircle",
  "octopus",
] as const;
// Saved IDs 10–18 belong to symbols, even when private artwork is absent.
const extraFlat: Record<number, { shape: ShapeId; color: string } | undefined> =
  {
    19: { shape: "capsule", color: "#8e89ef" },
    20: { shape: "hexagon", color: "#5cbd9e" },
    21: { shape: "square", color: "#ef8468" },
    22: { shape: "diamond", color: "#67b6ee" },
    23: { shape: "pentagon", color: "#f5bc55" },
    24: { shape: "jellyfish", color: "#ee91bc" },
  };
// Zero is a legacy record, interpreted by this Mac's original preference.
// Never offer it as a new choice. Both explicit IDs travel with the bot.
export const circle = 25;
export const droplet = 26;
export const savedPortrait = (id: number, round: boolean) =>
  id === 0 ? (round ? circle : droplet) : id;
const flatShape = (id: number) =>
  id === circle
    ? "circle"
    : id === droplet
      ? "droplet"
      : (extraFlat[id]?.shape ?? shapes[id]);
// The flat renderer projects the same gaze onto different contours. Offset
// the head at rest by the measured eye-line error relative to the circle.
// The correction fades with the pose as the face turns toward the pointer.
const restCorrection: Partial<Record<ShapeId, number>> = {
  pebble: 4.7,
  cloud: 5.5,
  ghost: -2.8,
  triangle: -2.8,
  squircle: 2.7,
  octopus: -4.4,
  capsule: 11.1,
  hexagon: -1.1,
  square: 3.4,
  diamond: -4.4,
  pentagon: 0.8,
  jellyfish: 4.4,
};
const restTilt = (id: number) =>
  rest.tilt + (restCorrection[flatShape(id)] ?? 0);
export const AvatarStyle = createContext(true);
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
function subscribe(change: () => void) {
  reduced.addEventListener("change", change);
  return () => reduced.removeEventListener("change", change);
}
const isReduced = () => reduced.matches;

// Share one pointer sample across all portraits. Only measure visible faces,
// and only when the pointer or layout moves. Bloub owns the playback clock.
type Target = {
  x: number;
  y: number;
  on: boolean;
  // Told when the pointer or focus arrives and leaves.
  notice?: (on: boolean) => void;
};
const faces = new Map<Element, Target>();
const visible = new Set<Element>();
let pointer: PointerEvent | undefined;
let frame = 0;
const observer = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!faces.has(entry.target)) continue;
    if (entry.isIntersecting) visible.add(entry.target);
    else visible.delete(entry.target);
  }
  schedule();
  sampleSymbols();
});
// Let CSS interpolate between sparse samples of the same poses Bloub uses.
// Idle and offscreen symbols don't keep a clock running.
const moving = new Map<
  HTMLElement,
  { mood: Mood; since: number; id: number }
>();
let sample: ReturnType<typeof setTimeout> | undefined;
function sampleSymbols() {
  clearTimeout(sample);
  sample = undefined;
  const now = performance.now() / 1000;
  for (const [face, { mood, since, id }] of moving) {
    if (!visible.has(face) || document.hidden) continue;
    const pose = act(mood, id, now, now - since);
    face.style.setProperty("--task-x", (pose.yaw * 0.38).toFixed(2) + "px");
    face.style.setProperty("--task-y", (-pose.pitch * 0.44).toFixed(2) + "px");
    face.style.setProperty("--task-tilt", (pose.tilt * 0.7).toFixed(2) + "deg");
    sample ??= setTimeout(sampleSymbols, 80);
  }
}
function schedule() {
  if (!frame) frame = requestAnimationFrame(measure);
}
function move(event: PointerEvent) {
  pointer = event.pointerType === "touch" ? undefined : event;
  schedule();
}
function reset() {
  pointer = undefined;
  sampleSymbols();
  schedule();
  beat();
}
// Between moves a face is a still picture. A shared beat picks who blinks, so
// a long roster rests completely in between instead of redrawing all the time.
const blinkers = new Map<Element, () => void>();
let pulse: ReturnType<typeof setTimeout> | undefined;
function beat() {
  clearTimeout(pulse);
  pulse = undefined;
  if (!blinkers.size || document.hidden) return;
  pulse = setTimeout(
    () => {
      for (const [face, blink] of blinkers)
        if (visible.has(face) && Math.random() < 0.6) blink();
      beat();
    },
    2000 + Math.random() * 1600,
  );
}
function blinks(face: Element, blink: () => void) {
  blinkers.set(face, blink);
  if (!pulse) beat();
  return () => {
    blinkers.delete(face);
    if (!blinkers.size) beat();
  };
}
const within = (x: number) => Math.max(-1, Math.min(1, x));
function measure() {
  frame = 0;
  // Read every box before writing, so faces don't force layout on each other.
  for (const face of visible) {
    const target = faces.get(face)!;
    target.x = target.y = 0;
    target.on = false;
    if (
      face.closest("[inert]") ||
      face.matches('[data-mood="asleep"], [data-mood="thinking"]')
    )
      continue;
    if (face.closest("button:focus-visible")) {
      target.on = true;
      continue;
    }
    if (!pointer) continue;
    const { clientX: x, clientY: y } = pointer;
    // A bot looks up as soon as the pointer reaches its row or title.
    const area = (
      face.closest("button, [data-watching]") ?? face
    ).getBoundingClientRect();
    if (x < area.left || x > area.right || y < area.top || y > area.bottom)
      continue;
    const { left, top, width, height } = face.getBoundingClientRect();
    if (!width || !height) continue;
    target.on = true;
    target.x = within(((x - left) / width) * 2 - 1);
    target.y = within(((y - top) / height) * 2 - 1);
  }
  for (const face of visible) {
    if (!(face instanceof HTMLElement)) continue;
    const { x, y, on, notice } = faces.get(face)!;
    if (face.hasAttribute("data-look") !== on) {
      face.toggleAttribute("data-look", on);
      notice?.(on);
    }
    if (!face.dataset.symbol) continue;
    face.style.setProperty("--look-x", on ? x * 10 + "px" : null);
    face.style.setProperty("--look-y", on ? y * 9 + "px" : null);
    face.style.setProperty("--look-angle", on ? "0deg" : null);
  }
}
function track(face: Element, target: Target) {
  if (!faces.size) {
    window.addEventListener("pointermove", move);
    window.addEventListener("resize", schedule);
    window.addEventListener("focusin", schedule);
    window.addEventListener("focusout", schedule);
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("blur", reset);
    document.addEventListener("pointerleave", reset);
    document.addEventListener("visibilitychange", reset);
  }
  faces.set(face, target);
  observer.observe(face);
  return () => {
    if (target.on) target.notice?.(false);
    target.on = false;
    target.x = target.y = 0;
    faces.delete(face);
    visible.delete(face);
    observer.unobserve(face);
    face.removeAttribute("data-look");
    if (face instanceof HTMLElement && face.dataset.symbol) {
      for (const key of ["--look-x", "--look-y", "--look-angle"])
        face.style.removeProperty(key);
    }
    if (faces.size) return;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("resize", schedule);
    window.removeEventListener("focusin", schedule);
    window.removeEventListener("focusout", schedule);
    window.removeEventListener("scroll", schedule, true);
    window.removeEventListener("blur", reset);
    document.removeEventListener("pointerleave", reset);
    document.removeEventListener("visibilitychange", reset);
    cancelAnimationFrame(frame);
    frame = 0;
    pointer = undefined;
  };
}
// Left alone for a few minutes, bots with nothing to do doze off together.
const patience = 3 * 60_000;
const activity = ["pointermove", "pointerdown", "keydown", "wheel"] as const;
const dozers = new Set<() => void>();
let dozing = false;
let nap: ReturnType<typeof setTimeout> | undefined;
function doze(value: boolean) {
  if (dozing === value) return;
  dozing = value;
  for (const change of dozers) change();
}
function stir() {
  clearTimeout(nap);
  nap = setTimeout(doze, patience, true);
  doze(false);
}
function attend(change: () => void) {
  if (!dozers.size) {
    for (const type of activity)
      window.addEventListener(type, stir, { capture: true, passive: true });
    stir();
  }
  dozers.add(change);
  return () => {
    dozers.delete(change);
    if (dozers.size) return;
    for (const type of activity)
      window.removeEventListener(type, stir, { capture: true });
    clearTimeout(nap);
    dozing = false;
  };
}
const isDozing = () => dozing;

const oval = (w: number, h: number) =>
  [
    { w, h, open: 1 },
    { w, h, open: 1 },
  ] as const;
const plain = (id: string, w: number, h: number): BotExpression => ({
  id,
  gaze: { yaw: rest.yaw, pitch: rest.pitch, roll: 0 },
  split: 15.5,
  eyes: oval(w, h),
});
const calm = plain("calm", 0.22, 0.48);
const awake = plain("awake", 0.26, 0.54);
const startled = plain("startled", 0.31, 0.6);
// One eye narrows, which reads as doubt even at list size.
const puzzled: BotExpression = {
  ...calm,
  id: "puzzled",
  eyes: [
    { w: 0.27, h: 0.54, open: 1 },
    { w: 0.22, h: 0.27, open: 1 },
  ],
};
// The lids below are drawn over the face while its eyes are shut.
const shut: BotExpression = {
  ...calm,
  id: "shut",
  eyes: [
    { w: 0.001, h: 0.001, open: 0 },
    { w: 0.001, h: 0.001, open: 0 },
  ],
};

// Blends the pose for a mood toward the pointer. The head tilt goes to the
// drawing as a style, because it turns the whole silhouette.
function attention(seed: number) {
  // Keep the eyes below the narrow tips of the triangle and droplet.
  const home = {
    ...rest,
    pitch:
      seed === droplet ? 0 : flatShape(seed) === "triangle" ? 10 : rest.pitch,
    tilt: restTilt(seed),
  };
  const frozen = () => ({
    yaw: home.yaw,
    pitch: home.pitch,
    mix: 1,
    spin: 0,
    wander: 0,
  });
  const target: Target = { x: 0, y: 0, on: false };
  const self = {
    target,
    mood: "" as Mood,
    face: null as HTMLElement | null,
  };
  let nx = 0,
    ny = 0,
    near = 0,
    tilt = NaN,
    mood: Mood = "",
    began = -1,
    previous = 0,
    pose = home,
    held = home;
  const toward = (from: number, to: number, k: number) =>
    from + (to - from) * k;
  const part = (seconds: number, from: number, length: number) =>
    Math.max(0, Math.min(1, (seconds - from) / length));
  const gaze = (seconds: number) => {
    // Use elapsed time so pointer response survives frame drops and playback
    // clock resets. A glance lands faster than a return to rest.
    const dt = Math.max(0, Math.min(0.1, seconds - previous));
    if (seconds < previous || mood !== self.mood) {
      mood = self.mood;
      held = pose;
      began = seconds;
    }
    previous = seconds;
    const following = target.on && mood !== "asleep";
    near = toward(
      near,
      following ? 1 : 0,
      1 - Math.exp(-dt / (following ? 0.068 : 0.105)),
    );
    if (following) {
      nx = toward(nx, target.x, 1 - Math.exp(-dt / 0.055));
      ny = toward(ny, target.y, 1 - Math.exp(-dt / 0.055));
    }
    const task = mood ? act(mood, seed, seconds, seconds - began) : home;
    const settled = part(seconds, began, 0.32);
    const blend = (key: "yaw" | "pitch" | "tilt") =>
      toward(held[key], task[key], ease(settled));
    pose = { yaw: blend("yaw"), pitch: blend("pitch"), tilt: blend("tilt") };
    const lean = Math.round(toward(pose.tilt, 0, near) * 10) / 10;
    if (lean !== tilt)
      self.face?.style.setProperty("--tilt", (tilt = lean) + "deg");
    return {
      yaw: toward(pose.yaw, nx * 27, near),
      pitch: toward(pose.pitch, 2 - ny * 20, near),
      mix: 1,
      spin: 0,
      wander: 0,
    };
  };
  return Object.assign(self, { gaze, frozen });
}
const closed = (face: BotExpression): BotExpression => ({
  ...face,
  id: face.id + "-closed",
  eyes: [
    { ...face.eyes[0], open: 0 },
    { ...face.eyes[1], open: 0 },
  ],
});
// Whether a face has nothing left to move, given what should start it again.
// Then its drawing stops, apart from a blink.
function useSettled(
  ref: RefObject<HTMLElement | null>,
  moving: boolean,
  look: object,
  asleep: boolean,
) {
  const scene = useMemo(() => ({}), [moving, look, asleep]);
  const [settled, settle] = useState<object>();
  const [shutting, shutEyes] = useState(false);
  const quiet = !moving && settled === scene;
  useEffect(() => {
    if (moving) return;
    const timer = setTimeout(settle, 800, scene);
    return () => clearTimeout(timer);
  }, [scene, moving]);
  useEffect(() => {
    if (!quiet || asleep || !ref.current) return;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const stop = blinks(ref.current, () => {
      const start = Math.random() * 180;
      timers.add(setTimeout(shutEyes, start, true));
      timers.add(setTimeout(shutEyes, start + 200, false));
    });
    return () => {
      stop();
      timers.forEach(clearTimeout);
      shutEyes(false);
    };
  }, [quiet, asleep]);
  return { quiet, blinking: quiet && shutting };
}
// Short moves that play once over whatever the bot is doing.
const gestures = { cheer: 1050, nod: 400, wake: 640, turn: 480 };
type Gesture = keyof typeof gestures;
export type FaceProps = {
  photo?: string;
  color?: string | null;
  id: number;
  unread?: boolean;
  animated?: boolean;
  signal?: Signal;
  // The latest reply arrived in full, so leaving work is worth celebrating.
  succeeded?: boolean;
  thinking?: boolean;
  feeling?: Feeling;
  // Just created, so it introduces itself.
  fresh?: boolean;
};
// The portrait keeps its shape. A mark with its own outline carries the state,
// so it reads the same on photos and symbols, without color and without motion.
function Badge({ signal }: { signal: Signal | "done" }) {
  if (!signal) return null;
  return (
    <span className="signal" data-signal={signal}>
      {signal === "review" ? (
        "!"
      ) : signal === "done" ? (
        <Check />
      ) : signal === "computer" ? (
        <Monitor />
      ) : (
        <Dots />
      )}
    </span>
  );
}
// Closed eyes: raised for a smile, lowered in sleep.
const lids = {
  smile: "M35.5 48.5q4.5-8 9 0M51.5 48.5q4.5-8 9 0",
  sleep: "M35 51q4.5 5 9 0M52 51q4.5 5 9 0",
};
const Lids = ({
  kind,
  ink,
  at = "",
}: {
  kind: keyof typeof lids;
  ink: string;
  at?: string;
}) => (
  <svg className="lids" viewBox="0 0 96 96">
    <path
      d={lids[kind]}
      transform={at}
      fill="none"
      stroke={ink}
      strokeWidth="3.6"
      strokeLinecap="round"
    />
  </svg>
);
const Snore = () => (
  <span className="snore">
    <i>z</i>
    <i>z</i>
  </span>
);
const Dots = () => (
  <>
    <i />
    <i />
    <i />
  </>
);
export const Face = memo(function Face({
  photo,
  id: storedId,
  color,
  unread,
  animated = true,
  signal = "",
  succeeded,
  thinking,
  feeling,
  fresh,
}: FaceProps) {
  const id = savedPortrait(storedId, useContext(AvatarStyle));
  const still = useSyncExternalStore(subscribe, isReduced) || !animated;
  const ref = useRef<HTMLSpanElement>(null);
  const look = useMemo(() => attention(id), [id, still]);
  const priorUnread = useRef(unread);
  const [alert, flash] = useState(false);
  const busy = signal === "working" || signal === "computer";
  const idle = useSyncExternalStore(attend, isDozing);
  const mood: Mood = thinking
    ? "thinking"
    : (feeling ??
      (busy ? "working" : idle && !still && !signal ? "asleep" : ""));
  const stuck = mood === "stuck";
  const asleep = mood === "asleep";
  const now = { busy, signal, asleep, mood, id, color, fresh: false };
  const prior = useRef(now);
  const [gesture, play] = useState<Gesture | "">("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const cheer = gesture === "cheer";
  const [watched, watch] = useState(false);
  look.target.notice = watch;
  const [finished, finish] = useState(false);
  look.mood = mood;
  function perform(...[next, ...rest]: Gesture[]) {
    clearTimeout(timer.current);
    play(next ?? "");
    if (next)
      timer.current = setTimeout(() => perform(...rest), gestures[next]);
  }
  useLayoutEffect(() => {
    const was = prior.current;
    prior.current = { ...now, fresh: !!fresh };
    const changed = was.id !== id;
    const ended = !changed && was.busy && !signal && succeeded && !mood;
    if (ended) finish(true);
    else if (signal || changed) finish(false);
    // Cancel the entire sequence, including a queued smile, on interruption.
    if (still || asleep || stuck || thinking) return perform();
    if (ended) return perform("cheer");
    if (busy && was.signal === "review") return perform("nod");
    if (signal || mood) {
      if (signal !== was.signal || mood !== was.mood || changed) perform();
      return;
    }
    if (fresh && !was.fresh) perform("turn", "cheer");
    else if (was.asleep) perform("wake");
    else if (changed) perform("turn");
    else if (was.color !== color) perform("nod");
    else if (was.signal || was.mood) perform();
  }, [
    busy,
    signal,
    succeeded,
    still,
    asleep,
    mood,
    id,
    color,
    fresh,
    thinking,
  ]);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    const newArrival = unread && priorUnread.current === false;
    priorUnread.current = unread;
    if ((signal !== "review" && !newArrival) || still || stuck) return;
    flash(true);
    const timer = setTimeout(() => flash(false), 1600);
    return () => {
      clearTimeout(timer);
      flash(false);
    };
  }, [signal, still, unread, stuck]);
  useLayoutEffect(() => {
    const face = ref.current;
    if (!face || still) return;
    schedule();
    if (
      !face.dataset.symbol ||
      !mood ||
      !["working", "writing", "listening", "talking"].includes(mood)
    )
      return;
    moving.set(face, { id, mood, since: performance.now() / 1000 });
    sampleSymbols();
    return () => {
      moving.delete(face);
      for (const key of ["--task-x", "--task-y", "--task-tilt"])
        face.style.removeProperty(key);
      if (!moving.size) clearTimeout(sample);
    };
  }, [id, mood, still, photo]);
  useLayoutEffect(() => {
    look.face = ref.current;
    ref.current?.style.removeProperty("--tilt");
    if (ref.current && !still) return track(ref.current, look.target);
  }, [still, look, id, photo]);
  const flat = !photo && !(id >= 10 && id <= 18);
  const { quiet, blinking } = useSettled(
    ref,
    still || !flat || watched || alert || !!gesture || (!!mood && !asleep),
    look,
    asleep,
  );
  // The check stays until the reply is opened.
  const mark = (
    <>
      <Badge signal={signal || (finished && unread ? "done" : "")} />
      {asleep && <Snore />}
    </>
  );
  const state = {
    "aria-hidden": true,
    "data-still": still || undefined,
    "data-mood": mood || undefined,
    "data-gesture": gesture || undefined,
    "data-cheer": cheer || undefined,
  } as const;
  const eyes = cheer ? "smile" : asleep ? "sleep" : undefined;
  if (thinking && photo)
    return (
      <span className="face thinking-dots" {...state}>
        <Dots />
      </span>
    );
  if (photo)
    return (
      <span className="face" {...state} data-photo>
        <img
          src={photo}
          alt=""
          style={{ width: "100%", height: "100%", borderRadius: "50%" }}
        />
        {mark}
      </span>
    );
  if ([3, 4, 5].includes(id))
    return (
      <span className="group">
        <Face id={id + 3} animated={false} />
        <Face id={1} animated={false} />
        <Face id={2} animated={false} />
        <small>+{id - 1}</small>
      </span>
    );
  if (id >= 10 && id <= 18)
    return (
      <span
        ref={ref}
        className="face"
        data-symbol={id}
        {...state}
        style={{ "--seed": id } as CSSProperties}
      >
        {local && id < 13 ? (
          <local.Portrait id={id} color={color} Eyes={SymbolEyes} />
        ) : (
          <SymbolFace id={symbolId(id)} color={color} />
        )}
        {eyes && <Lids kind={eyes} {...eyesOn(id, color)} />}
        {mark}
      </span>
    );
  const fill = colorOf(id, color) ?? colors[0];
  const expression = eyes
    ? shut
    : gesture === "wake"
      ? startled
      : stuck
        ? puzzled
        : busy || signal || mood === "listening" || mood === "talking"
          ? awake
          : calm;
  const shown = blinking ? closed(expression) : expression;
  const mono = id === circle;
  const pose = thinking
    ? "thinking"
    : alert && !gesture && !asleep && !busy && !still && !stuck
      ? "wink"
      : "idle";
  return (
    <span
      className="face"
      ref={ref}
      {...state}
      style={
        { "--seed": id, "--home-tilt": restTilt(id) + "deg" } as CSSProperties
      }
      data-mono={(mono && !color) || undefined}
      data-state={pose}
    >
      <BloubBot
        shape={flatShape(id) ?? "circle"}
        color={fill}
        paper={eyeColor(fill)}
        state={pose}
        expression={id === droplet ? { ...shown, split: 23 } : shown}
        fps={30}
        paused={quiet}
        autoPause
        initialPhase={id * 0.71}
        // A frozen frame needs the same fixed gaze as a live resting face.
        gaze={pose === "idle" ? (still ? look.frozen : look.gaze) : null}
        frozenAt={still ? (thinking ? 0.35 : 0) : undefined}
      />
      {eyes && <Lids kind={eyes} ink={eyeColor(fill)} />}
      {mark}
    </span>
  );
});

// Our own silhouettes. Keep them clear of model and engine makers' marks, so a
// bot never looks endorsed by one. An owner's own drawings can take 10 to 12 in
// a private checkout. These three then stay available as 13 to 15.
const originals = [
  { name: "Crown", color: "#f4c542", y: 61, x: 13, up: 8 },
  { name: "Screen", color: "#d5dae1", y: 57, x: 13, up: 12 },
  { name: "Cactus", color: "#58b368", y: 50, x: 8, up: 16 },
  { name: "Bloom", color: "#f590ad", y: 50, x: 10, up: 10 },
  { name: "Kit", color: "#e99a57", y: 56, x: 11, up: 9 },
  { name: "Arch", color: "#73bcca", y: 46, x: 10, up: 9 },
];
// Public builds also understand the original three at their private-build IDs.
// New IDs stay fixed in both catalogs.
const symbolId = (id: number) => (id >= 13 && id <= 15 ? id - 3 : id);
const original = (id: number) =>
  originals[id >= 16 ? id - 13 : symbolId(id) - 10];
const [local] = Object.values(
  import.meta.glob<{
    names: string[];
    colors?: string[];
    Portrait: ComponentType<{
      id: number;
      color?: string | null;
      Eyes: typeof SymbolEyes;
    }>;
  }>("../private/avatars.tsx", { eager: true }),
);
// What a bot's messages and controls are tinted with.
export const colorOf = (id: number, color?: string | null, round = true) =>
  color ??
  (savedPortrait(id, round) === circle
    ? "#fafafa"
    : id === droplet
      ? colors[0]
      : (colors[id] ??
        extraFlat[id]?.color ??
        local?.colors?.[id - 10] ??
        original(id)?.color));
export const portraitIds = [
  circle,
  droplet,
  1,
  2,
  6,
  7,
  8,
  9,
  10,
  11,
  12,
  ...(local ? [13, 14, 15] : []),
  16,
  17,
  18,
  ...Object.keys(extraFlat).map(Number),
];
const symbolName = (id: number) => local?.names[id - 10] ?? original(id).name;
export function PortraitPicker({
  selected,
  update,
  color,
}: {
  selected: number;
  update: (id: number) => void;
  color?: string | null;
}) {
  const current = savedPortrait(selected, useContext(AvatarStyle));
  const across = Math.ceil(portraitIds.length / 3);
  return (
    <div
      aria-label="Avatar"
      role="group"
      className="portraits"
      style={{ "--across": across } as CSSProperties}
    >
      {portraitIds.map((n) => (
        <button
          key={n}
          type="button"
          aria-label={(flatShape(n) ?? symbolName(n)) + " avatar"}
          aria-pressed={current === n}
          onClick={() => update(n)}
        >
          {/* Every shape wears the picked color, so the choice is only shape. */}
          <Face key={color} id={n} color={color} />
        </button>
      ))}
    </div>
  );
}
// Match the projected circle eyes in a 100-unit symbol. The silhouette
// already leans six degrees. Tilt the eye line the rest of the way, with
// a little more slant on each oval. Track from the center of the face.
export function SymbolEyes({
  ink,
  x,
  up,
  y = 50,
  scale = 1,
  travel = 1,
}: {
  ink: string;
  x: number;
  up: number;
  y?: number;
  scale?: number;
  travel?: number;
}) {
  // Limit pointer and keyframe travel inside narrow silhouettes without
  // shrinking the eyes or moving their resting point.
  const dx = `var(--look-x, var(--task-x, ${x / travel}px))`;
  const dy = `var(--look-y, var(--task-y, -${up / travel}px))`;
  return (
    <g transform={`translate(50 ${y}) scale(${travel})`}>
      <g className="thought" fill={ink} transform={`scale(${scale / travel})`}>
        {[-12, 0, 12].map((cx) => (
          <circle key={cx} cx={cx} r="4" />
        ))}
      </g>
      <g
        className="symbol-eyes"
        style={{
          transform: `translate(${dx}, ${dy})`,
          rotate: `var(--look-angle, ${rest.tilt + 6}deg)`,
        }}
      >
        <g
          fill={ink}
          transform={`scale(${scale / travel})`}
          style={{ transition: "inherit" }}
        >
          {[-10, 10].map((cx) => (
            <rect
              key={cx}
              x={cx - 4.5}
              y="-10"
              width="9"
              height="20"
              rx="4.5"
              style={{
                transformBox: "fill-box",
                transformOrigin: "center",
                rotate: "var(--look-angle, -9deg)",
                transition: "inherit",
              }}
            />
          ))}
        </g>
      </g>
    </g>
  );
}
function SymbolFace({ id, color }: FaceProps) {
  const shape = original(id);
  const fill = color ?? shape.color;
  // Screen places its eyes on the glass, while the others use the tint.
  const glass = color ? eyeColor(color) : "#17181b";
  return (
    <svg viewBox="0 0 100 100">
      {id === 10 ? (
        <path
          d="M12 84V32L32 47 50 17 68 47 88 32V84Z"
          fill={fill}
          stroke={fill}
          strokeWidth="16"
          strokeLinejoin="round"
        />
      ) : id === 11 ? (
        <>
          <path
            d="M50 22V9"
            stroke={fill}
            strokeWidth="6"
            strokeLinecap="round"
          />
          <rect x="4" y="18" width="92" height="77" rx="23" fill={fill} />
          <rect
            x="13"
            y="27"
            width="74"
            height="59"
            rx="15"
            fill={glass}
            data-glass
          />
        </>
      ) : id === 16 ? (
        <g fill={fill}>
          <circle cx="50" cy="50" r="34" />
          {[0, 60, 120, 180, 240, 300].map((angle) => (
            <circle
              key={angle}
              cx="50"
              cy="24"
              r="21"
              transform={`rotate(${angle} 50 50)`}
            />
          ))}
        </g>
      ) : id === 17 ? (
        <path
          fill={fill}
          d="M8 55 10 15Q11 5 19 11L37 24Q50 21 63 24L81 11Q89 5 90 15L92 55Q94 91 50 91T8 55Z"
        />
      ) : id === 18 ? (
        <path
          fill={fill}
          d="M8 50a42 42 0 0 1 84 0v27a14 14 0 0 1-28 0a14 11 0 0 0-28 0a14 14 0 0 1-28 0Z"
        />
      ) : (
        <>
          <path
            d="M34 63H15V43M66 52H85V31"
            fill="none"
            stroke={fill}
            strokeWidth="15"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect x="27" y="4" width="46" height="92" rx="23" fill={fill} />
        </>
      )}
      <SymbolEyes
        ink={eyeColor(id === 11 ? glass : fill)}
        y={shape.y}
        x={shape.x}
        up={shape.up}
        travel={id === 12 ? 0.65 : id === 18 ? 0.78 : 1}
        scale={id === 12 ? 0.85 : 1}
      />
    </svg>
  );
}
// Symbols fill their box, so closed eyes are larger and sit where their eyes do.
function eyesOn(id: number, color?: string | null) {
  const own = !local || id >= 13;
  const fill = colorOf(id, color);
  // Two of them have a face plate in the contrasting color.
  const plate = own ? symbolId(id) === 11 : id === 11 && !color;
  return {
    ink: plate ? eyeColor(color ? eyeColor(color) : "#17181b") : eyeColor(fill),
    at: `translate(-20 ${(own ? original(id).y : 50) - 70}) scale(1.42)`,
  };
}
