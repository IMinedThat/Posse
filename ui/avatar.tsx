import { eyeColor } from "./contrast.ts";
import type { Feeling, Signal } from "./presence.ts";
import { act, ease, type Mood, rest } from "./motion.ts";
import { Check, Monitor } from "lucide-react";
import { BloubBot, type BotExpression } from "@meowsora/bloub";
import {
  type ComponentType,
  type CSSProperties,
  createContext,
  memo,
  useContext,
  useEffect,
  useRef,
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
export const shapes = [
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
export const AvatarStyle = createContext(true);
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
function subscribe(change: () => void) {
  reduced.addEventListener("change", change);
  return () => reduced.removeEventListener("change", change);
}
const isReduced = () => reduced.matches;

// Share one pointer sample across all portraits. Only measure visible faces,
// and only when the pointer or layout moves. Bloub owns the playback clock.
type Target = { x: number; y: number; on: boolean };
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
});
function schedule() {
  if (!frame) frame = requestAnimationFrame(measure);
}
function move(event: PointerEvent) {
  pointer = event.pointerType === "touch" ? undefined : event;
  schedule();
}
function reset() {
  pointer = undefined;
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
    if (!pointer || face.closest("[inert]")) continue;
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
    const { x, y, on } = faces.get(face)!;
    face.toggleAttribute("data-look", on);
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
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("blur", reset);
    document.addEventListener("pointerleave", reset);
    document.addEventListener("visibilitychange", reset);
  }
  faces.set(face, target);
  observer.observe(face);
  return () => {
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
  const target = { x: 0, y: 0, on: false };
  const self = {
    target,
    mood: "" as Mood,
    // Whole turns still to make, and whether to dip the head once.
    turns: 0,
    nod: false,
    face: null as HTMLElement | null,
  };
  let nx = 0,
    ny = 0,
    near = 0,
    tilt = NaN,
    mood: Mood = "",
    began = -1,
    turned = -9,
    turns = 0,
    nodded = -9,
    pose = rest,
    held = rest;
  const toward = (from: number, to: number, k: number) =>
    from + (to - from) * k;
  const part = (seconds: number, from: number, length: number) =>
    Math.max(0, Math.min(1, (seconds - from) / length));
  const gaze = (seconds: number) => {
    // The clock starts again after a wink.
    if (seconds < began || seconds < turned || seconds < nodded)
      ((began = seconds - 1), (turned = nodded = -9));
    if (mood !== self.mood)
      ((mood = self.mood), (held = pose), (began = seconds));
    if (self.turns)
      ((turns = self.turns), (turned = seconds), (self.turns = 0));
    if (self.nod) ((nodded = seconds), (self.nod = false));
    near = toward(near, target.on && mood !== "asleep" ? 1 : 0, 0.3);
    nx = toward(nx, target.x, 0.32);
    ny = toward(ny, target.y, 0.32);
    const task = act(mood, seed, seconds, seconds - began);
    const settled = part(seconds, began, 0.45);
    const blend = (key: "yaw" | "pitch" | "tilt") =>
      toward(held[key], task[key], ease(settled));
    pose = { yaw: blend("yaw"), pitch: blend("pitch"), tilt: blend("tilt") };
    const lean = Math.round(toward(pose.tilt, 0, near) * 10) / 10;
    if (lean !== tilt)
      self.face?.style.setProperty("--tilt", (tilt = lean) + "deg");
    const turn = part(seconds, turned, 0.45 + turns * 0.4);
    const dip = Math.sin(part(seconds, nodded, 0.5) * Math.PI * 2) ** 2;
    return {
      yaw: toward(pose.yaw, nx * 27, near),
      pitch: toward(pose.pitch, 2 - ny * 20, near) - dip * 22,
      mix: 1,
      spin:
        turn < 1
          ? 360 * turns * (1 - ease(turn))
          : settled === 1 && near < 0.1
            ? task.spin
            : 0,
      wander: 0,
    };
  };
  return Object.assign(self, { gaze });
}
// Short moves that play once over whatever the bot is doing.
const gestures = { cheer: 1700, nod: 520, wake: 1100, turn: 900 };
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
  id,
  color,
  unread,
  animated = true,
  signal = "",
  succeeded,
  thinking,
  feeling,
  fresh,
}: FaceProps) {
  const modern = useContext(AvatarStyle);
  const still = useSyncExternalStore(subscribe, isReduced) || !animated;
  const ref = useRef<HTMLSpanElement>(null);
  const [look] = useState(() => attention(id));
  const priorUnread = useRef(unread);
  const [alert, flash] = useState(false);
  const busy = signal === "working" || signal === "computer";
  const idle = useSyncExternalStore(attend, isDozing);
  const mood: Mood = thinking
    ? "thinking"
    : (feeling ??
      (busy ? "working" : idle && !still && !signal ? "asleep" : ""));
  const asleep = mood === "asleep";
  const now = { busy, signal, asleep, id, color, fresh: false };
  const prior = useRef(now);
  const [gesture, play] = useState<Gesture | "">("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const cheer = gesture === "cheer";
  const [finished, finish] = useState(false);
  look.mood = mood;
  function perform(...[next, ...rest]: Gesture[]) {
    clearTimeout(timer.current);
    play(next ?? "");
    if (next)
      timer.current = setTimeout(() => perform(...rest), gestures[next]);
  }
  useEffect(() => {
    const was = prior.current;
    prior.current = { ...now, fresh: !!fresh };
    const ended = was.busy && !signal && succeeded;
    if (ended) finish(true);
    else if (busy) finish(false);
    if (still) return perform();
    if (fresh && !was.fresh) {
      look.turns = 2;
      perform("turn", "cheer");
    } else if (ended) perform("cheer");
    else if (busy && was.signal === "review") {
      look.nod = true;
      perform("nod");
    } else if (was.asleep && !asleep) perform("wake");
    else if (was.id !== id) {
      look.turns = 1;
      perform("turn");
    } else if (was.color !== color) {
      look.nod = true;
      perform("nod");
    } else if (signal && !was.signal) perform();
  }, [busy, signal, succeeded, still, asleep, id, color, fresh]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const stuck = mood === "stuck";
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
  useEffect(() => {
    look.face = ref.current;
    if (ref.current && !still) return track(ref.current, look.target);
  }, [still, look, id, photo]);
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
  const fill =
    color ?? (modern && id === 0 ? "#fafafa" : colors[id % colors.length]);
  if (thinking && (photo || id >= 10))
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
  if (id >= 10 && id <= 15)
    return (
      <span
        ref={ref}
        className="face"
        data-symbol={id}
        {...state}
        style={
          {
            "--seed": id,
            // Reading and writing already move the eyes around the face.
            "--reading":
              !still && (mood === "working" || mood === "writing")
                ? "0px"
                : undefined,
          } as CSSProperties
        }
      >
        {local && id < 13 ? (
          <local.Portrait id={id} color={color} Eyes={SymbolEyes} />
        ) : (
          <SymbolFace id={id < 13 ? id : id - 3} color={color} />
        )}
        {eyes && <Lids kind={eyes} {...eyesOn(id, color)} />}
        {mark}
      </span>
    );
  const mono = modern && id === 0;
  const pose = thinking
    ? "thinking"
    : alert && !gesture && !asleep
      ? "wink"
      : "idle";
  return (
    <span
      className="face"
      ref={ref}
      {...state}
      style={{ "--seed": id } as CSSProperties}
      data-mono={(mono && !color) || undefined}
      data-state={pose}
    >
      <BloubBot
        shape={mono ? "circle" : shapes[id % shapes.length]}
        color={fill}
        paper={eyeColor(fill)}
        state={pose}
        expression={
          eyes
            ? shut
            : gesture === "wake"
              ? startled
              : stuck
                ? puzzled
                : busy || signal || mood === "listening" || mood === "talking"
                  ? awake
                  : calm
        }
        // Breathing slowly needs very little drawing.
        fps={asleep && !gesture ? 8 : 24}
        autoPause
        initialPhase={id * 0.71}
        gaze={!still && pose === "idle" ? look.gaze : null}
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
const originals = ["Crown", "Screen", "Cactus"];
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
  (id === 0 && round
    ? "#fafafa"
    : id < 10
      ? colors[id]
      : [...(local?.colors ?? []), "#f4c542", "#d5dae1", "#58b368"][id - 10]);
export const symbols = local ? [...local.names, ...originals] : originals;
export const portraitIds = [0, 1, 2, 6, 7, 8, 9].concat(
  symbols.map((_, i) => i + 10),
);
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
  const dx = `var(--look-x, var(--reading, ${x / travel}px))`;
  const dy = `var(--look-y, var(--reading, -${up / travel}px))`;
  return (
    <g transform={`translate(50 ${y}) scale(${travel})`}>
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
  const fill = color ?? ["#f4c542", "#d5dae1", "#58b368"][id - 10];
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
        y={[61, 57, 50][id - 10]}
        x={id === 12 ? 8 : 13}
        up={[8, 12, 16][id - 10]}
        travel={id === 12 ? 0.7 : 1}
        scale={id === 12 ? 0.85 : 1}
      />
    </svg>
  );
}
// Symbols fill their box, so closed eyes are larger and sit where their eyes do.
function eyesOn(id: number, color?: string | null) {
  const own = local ? id - 13 : id - 10;
  const fill = colorOf(id, color);
  // Two of them have a face plate in the contrasting color.
  const plate = own === 1 || (id === 11 && !color);
  return {
    ink: plate ? eyeColor(color ? eyeColor(color) : "#17181b") : eyeColor(fill),
    at: `translate(-20 ${([11, 7, 0][own] ?? 0) - 20}) scale(1.42)`,
  };
}
