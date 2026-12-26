import { eyeColor } from "./contrast.ts";
import type { Feeling, Signal } from "./presence.ts";
import {
  act,
  ease,
  approach,
  expressionAt,
  type Mood,
  rest,
  settling,
} from "./motion.ts";
import { Check, Monitor } from "lucide-react";
import {
  BloubBot,
  BODY_RADIUS,
  type BotLayerContext,
  type BotExpression,
  type ShapeId,
} from "@meowsora/bloub";
import {
  type ComponentType,
  type CSSProperties,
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
import "./faces.css";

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
type Watch = "away" | "turning" | "held";
type Target = {
  x: number;
  y: number;
  on: boolean;
  held?: { x: number; y: number };
  notice?: (state: Watch) => void;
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
// Symbols strike the same poses as the faces Bloub draws, as often as those do.
// Idle and offscreen symbols don't keep a clock running.
const moving = new Map<
  HTMLElement,
  { mood: Mood; since: number; id: number; inline: boolean; start?: number }
>();
let sample: ReturnType<typeof setTimeout> | undefined;
let drawing = 0,
  sampled = 0,
  joined = 0;
function rouse() {
  clearTimeout(sample);
  cancelAnimationFrame(drawing);
  sample = undefined;
  drawing = 0;
}
// When faces of both kinds move, they share a frame. Taking turns would make the
// window draw twice as often. The others set the pace, because they are drawn
// just after a frame and not in one.
function joinFrame() {
  joined = performance.now();
  if (sample !== undefined && joined - sampled > 10) sampleSymbols();
}
function sampleSymbols() {
  rouse();
  sampled = performance.now();
  const now = sampled / 1000;
  for (const [face, { mood, since, id, inline, start }] of moving) {
    if (!visible.has(face) || document.hidden) continue;
    const pose = act(mood, id, now, now - since, inline);
    if (start !== undefined) {
      const beat = expressionAt(now - start, inline, id);
      // Symbols have smaller patches of colour. Keep the eyes in view
      // at the turn instead of sending them across the outline.
      pose.tilt += beat.tilt;
      pose.pitch -= beat.lift * 11;
      face.style.setProperty(
        "--eye-size",
        beat.width.toFixed(2) +
          " " +
          beat.height.toFixed(2),
      );
    }
    face.style.setProperty("--task-x", (pose.yaw * 0.38).toFixed(2) + "px");
    face.style.setProperty("--task-y", (-pose.pitch * 0.44).toFixed(2) + "px");
    face.style.setProperty("--task-tilt", (pose.tilt * 0.7).toFixed(2) + "deg");
    // Until here the styles blended the last pose into this one.
    if (start !== undefined && now - since > 0.32)
      face.toggleAttribute("data-sampled", true);
    sample ??= setTimeout(
      () => {
        drawing = requestAnimationFrame(sampleSymbols);
      },
      sampled - joined < 60 ? 45 : 26,
    );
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
      face.matches('[data-busy], [data-mood="asleep"], [data-mood="thinking"]')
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
    const target = faces.get(face)!;
    const { x, y, on, held } = target;
    // Focus, scrolling or a move inside the same row can redirect a held gaze.
    if (
      face.hasAttribute("data-look") !== on ||
      (held && (held.x !== x || held.y !== y))
    ) {
      face.toggleAttribute("data-look", on);
      target.held = undefined;
      target.notice?.(on ? "turning" : "away");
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
    if (target.on) target.notice?.("away");
    target.held = undefined;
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
// Someone points at it: the eyes open a little while the head comes up.
const attentive = plain("attentive", 0.24, 0.52);
const startled = plain("startled", 0.31, 0.6);
// Widen the eyes for a search and narrow them to follow a line of text.
const workEyes: Partial<Record<Mood, BotExpression>> = {
  searching: plain("searching", 0.3, 0.6),
  reading: plain("reading", 0.26, 0.38),
  writing: plain("writing", 0.23, 0.43),
  pondering: {
    ...awake,
    id: "pondering",
    eyes: [
      { w: 0.26, h: 0.48, open: 1 },
      { w: 0.28, h: 0.59, open: 1 },
    ],
  },
};
// Both eyes half shut and level: cut off, and waiting.
const waiting = plain("waiting", 0.27, 0.2);
// Lets go of the work without a smile.
const lowered = plain("lowered", 0.24, 0.24);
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
function attention(seed: number, inline: boolean) {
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
    blink: 0,
  });
  const target: Target = { x: 0, y: 0, on: false };
  const self = {
    target,
    mood: "" as Mood,
    busy: false,
    beat: expressionAt(0, inline),
    face: null as HTMLElement | null,
  };
  let nx = 0,
    ny = 0,
    near = 0,
    speed = 0,
    tilt = NaN,
    mood: Mood = "",
    began = -1,
    started: number | undefined,
    previous = 0,
    pose = home,
    held = home;
  const toward = (from: number, to: number, k: number) =>
    from + (to - from) * k;
  const part = (seconds: number, from: number, length: number) =>
    Math.max(0, Math.min(1, (seconds - from) / length));
  const gaze = (seconds: number) => {
    joinFrame();
    // Use elapsed time so pointer response survives frame drops and playback
    // clock resets.
    const dt = Math.max(0, Math.min(0.1, seconds - previous));
    if (seconds < previous || mood !== self.mood) {
      mood = self.mood;
      held = pose;
      began = seconds;
    }
    if (!self.busy || seconds < previous) started = undefined;
    if (self.busy) {
      started ??= seconds;
      self.beat = expressionAt(seconds - started, inline, seed);
    }
    previous = seconds;
    const following = target.on && mood !== "asleep" && !self.busy;
    // Nobody was there a moment ago, so there is no old glance to leave from.
    if (following && near < 0.01) {
      nx = target.x;
      ny = target.y;
    }
    ({ near, speed } = approach({ near, speed }, following, dt));
    if (following) {
      nx = toward(nx, target.x, 1 - Math.exp(-dt / 0.055));
      ny = toward(ny, target.y, 1 - Math.exp(-dt / 0.055));
      // Playback can lag behind wall time or stop offscreen. Finish the turn
      // on its own clock, snapping the subpixel remainder to the exact target.
      if (
        !target.held &&
        Math.abs(1 - near) < 0.0001 &&
        Math.abs(nx - target.x) < 0.0001 &&
        Math.abs(ny - target.y) < 0.0001
      ) {
        near = 1;
        speed = 0;
        nx = target.x;
        ny = target.y;
        target.held = { x: nx, y: ny };
        target.notice?.("held");
      }
    }
    const task = mood
      ? act(mood, seed, seconds, seconds - began, inline)
      : home;
    if (self.busy && task !== home && task !== rest) {
      // Centre the eyes for their trip around the silhouette.
      const turn = Math.min(1, Math.abs(self.beat.lift) * 2);
      task.yaw *= 1 - turn;
      task.pitch *= 1 - turn;
      task.tilt += self.beat.tilt;
    }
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
      blink: 0,
    };
  };
  return Object.assign(self, { gaze, frozen });
}
// Use the renderer's projected eye positions, changing the actual
// radii so short eyes become dots. Clip both passes of the roll to the body.
function workingLayer(
  { frame, uid, ink }: BotLayerContext,
  beat: ReturnType<typeof expressionAt>,
) {
  const { bodyPath, eyes } = frame();
  const clip = "work-" + uid;
  const passes = [beat.lift];
  if (Math.abs(beat.lift) > 0.6)
    passes.push(beat.lift - 2 * Math.sign(beat.lift));
  return (
    <>
      <path d={bodyPath} fill={ink()} />
      <clipPath id={clip}>
        <path d={bodyPath} />
      </clipPath>
      <g
        clipPath={`url(#${clip})`}
        fill={eyeColor(ink())}
        className="work-eyes"
      >
        {passes.map((offset, index) => (
          <g key={index} transform={`translate(0 ${offset * BODY_RADIUS})`}>
            {eyes.map((eye) => {
              const w = eye.w * beat.width,
                h = eye.h * beat.height;
              return (
                <rect
                  key={eye.side}
                  x={-w / 2}
                  y={-h / 2}
                  width={w}
                  height={h}
                  rx={Math.min(w, h) / 2}
                  transform={eye.matrix}
                  opacity={eye.alpha}
                />
              );
            })}
          </g>
        ))}
      </g>
    </>
  );
}
// A settled face stays still until its pose or activity changes.
function useSettled(
  moving: boolean,
  watch: Watch,
  look: object,
  asleep: boolean,
  after: number,
) {
  const resting = !moving && watch === "away";
  const scene = useMemo(() => ({}), [resting, look, asleep, after]);
  const [settled, settle] = useState<object>();
  useEffect(() => {
    if (!resting) return;
    const timer = setTimeout(settle, after, scene);
    return () => clearTimeout(timer);
  }, [scene, resting, after]);
  return !moving && (watch === "held" || (resting && settled === scene));
}
// Short moves that play once over whatever the bot is doing.
const gestures = { cheer: 5400, nod: 400, wake: 640, turn: 480, settle: 560 };
type Gesture = keyof typeof gestures;
export type FaceProps = {
  photo?: string;
  color?: string | null;
  id: number;
  unread?: boolean;
  animated?: boolean;
  inline?: boolean;
  signal?: Signal;
  // The latest reply arrived in full, so leaving work is worth celebrating.
  succeeded?: boolean;
  run?: string;
  acknowledging?: boolean;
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
  smile: "M35 49q4.75-10 9.5 0M51.5 49q4.75-10 9.5 0",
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
  inline = false,
  signal = "",
  succeeded,
  run,
  acknowledging,
  thinking,
  feeling,
  fresh,
}: FaceProps) {
  const id = savedPortrait(storedId, useContext(AvatarStyle));
  const reducedMotion = useSyncExternalStore(subscribe, isReduced);
  const still = reducedMotion || !animated;
  const ref = useRef<HTMLSpanElement>(null);
  const look = useMemo(() => attention(id, inline), [id, still, inline]);
  const symbolStart = useRef<number>(undefined);
  const priorUnread = useRef(unread);
  const [alert, flash] = useState(false);
  const busy = signal === "working" || signal === "computer";
  const idle = useSyncExternalStore(attend, isDozing);
  const mood: Mood = thinking
    ? "thinking"
    : (feeling ??
      (busy ? "working" : idle && !still && !signal ? "asleep" : ""));
  const stuck = mood === "stuck";
  const interrupted = mood === "interrupted";
  const asleep = mood === "asleep";
  const now = { busy, signal, asleep, mood, id, color, run, fresh: false };
  const prior = useRef(now);
  const [gesture, play] = useState<Gesture | "">("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const cheer = gesture === "cheer";
  const [watchState, watch] = useState<Watch>("away");
  look.target.notice = watch;
  const [finished, finish] = useState<string>();
  look.mood = mood;
  look.busy = busy;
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
    const over =
      !changed && was.busy && !signal && !mood && !!run && was.run === run;
    const ended = over && succeeded;
    if (ended && unread) finish(run);
    else if (signal || changed || !unread || run !== finished)
      finish(undefined);
    // Cancel the entire sequence, including a queued smile, on interruption.
    if (still || asleep || stuck || interrupted || thinking) return perform();
    if (ended) return perform("cheer");
    // It was stopped or declined, which is nobody's success.
    if (over) return perform("settle");
    if (busy && was.signal === "review") return perform("nod");
    if (signal || mood) {
      if (signal !== was.signal || mood !== was.mood || changed) perform();
      return;
    }
    if (fresh && !was.fresh) perform("turn");
    else if (was.asleep) perform("wake");
    else if (changed) perform("turn");
    else if (was.color !== color) perform("nod");
    else if (was.signal || was.mood || was.run !== run) perform();
  }, [
    busy,
    signal,
    succeeded,
    run,
    unread,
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
    if ((signal !== "review" && !newArrival) || still || stuck || interrupted)
      return;
    flash(true);
    const timer = setTimeout(() => flash(false), 1600);
    return () => {
      clearTimeout(timer);
      flash(false);
    };
  }, [signal, still, unread, stuck, interrupted]);
  useLayoutEffect(() => {
    const face = ref.current;
    if (!busy || still) symbolStart.current = undefined;
    if (!face || still) return;
    schedule();
    if (
      !face.dataset.symbol ||
      !mood ||
      !(busy || mood === "listening" || mood === "talking")
    )
      return;
    const since = performance.now() / 1000;
    if (busy) symbolStart.current ??= since;
    moving.set(face, { id, mood, since, inline, start: symbolStart.current });
    sampleSymbols();
    return () => {
      moving.delete(face);
      face.removeAttribute("data-sampled");
      for (const key of ["--task-x", "--task-y", "--task-tilt", "--eye-size"])
        face.style.removeProperty(key);
      if (!moving.size) rouse();
    };
  }, [id, mood, still, photo, busy, inline]);
  useLayoutEffect(() => {
    look.face = ref.current;
    ref.current?.style.removeProperty("--tilt");
    if (ref.current && !still) return track(ref.current, look.target);
  }, [still, look, id, photo]);
  const flat = !photo && !(id >= 10 && id <= 18);
  const quiet = useSettled(
    still ||
      !flat ||
      alert ||
      !!gesture ||
      (!!mood && !asleep && !settling[mood]),
    watchState,
    look,
    asleep,
    settling[mood] ?? 800,
  );
  // The check stays until the reply is opened.
  const mark = (
    <>
      <Badge
        signal={
          signal ||
          (finished && run === finished && unread && succeeded ? "done" : "")
        }
      />
      {asleep && <Snore />}
    </>
  );
  const state = {
    "aria-hidden": true,
    "data-still": still || undefined,
    "data-busy": busy || undefined,
    "data-mood": mood || undefined,
    "data-ack": (!reducedMotion && acknowledging) || undefined,
    "data-gesture": gesture || undefined,
    "data-cheer": cheer || undefined,
    "data-corner": fillsCorner(id) || undefined,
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
        : interrupted
          ? waiting
          : gesture === "settle"
            ? lowered
            : busy || signal || mood === "listening" || mood === "talking"
              ? (workEyes[mood] ?? awake)
              : watchState !== "away"
                ? attentive
                : calm;
  const mono = id === circle;
  const pose = thinking
    ? "thinking"
    : alert && !gesture && !asleep && !busy && !still && !stuck && !interrupted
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
        expression={id === droplet ? { ...expression, split: 23 } : expression}
        layer={
          cheer
            ? ({ frame, ink }) => <path d={frame().bodyPath} fill={ink()} />
            : busy && !still && pose === "idle"
              ? (context) => workingLayer(context, look.beat)
              : undefined
        }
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
// Silhouettes that reach the corner where the state's mark sits. There the mark
// moves out a little, so it doesn't bite into them.
const wide = new Set<ShapeId | undefined>([
  "circle",
  "droplet",
  "ghost",
  "squircle",
  "square",
  "hexagon",
  "pentagon",
  "diamond",
]);
function fillsCorner(id: number) {
  if (id < 10 || id > 18) return wide.has(flatShape(id));
  if (local && id < 13) return id === 11;
  return [10, 11, 18].includes(symbolId(id));
}
const symbolName = (id: number) => local?.names[id - 10] ?? original(id).name;
// Shapes go by a lowercase name in the drawing library and symbols by a title.
export const portraitName = (id: number) => {
  const name = flatShape(id) ?? symbolName(id);
  return name[0].toUpperCase() + name.slice(1);
};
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
          aria-label={portraitName(n) + " avatar"}
          title={portraitName(n)}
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
