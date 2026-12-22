import { eyeColor } from "./contrast.ts";
import type { Signal } from "./presence.ts";
import { Monitor } from "lucide-react";
import { BloubBot, lookTarget } from "@meowsora/bloub";
import {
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
type Target = { x: number; y: number };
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
function measure() {
  frame = 0;
  for (const face of visible) {
    const target = faces.get(face)!;
    target.x = target.y = 0;
    if (!pointer || face.closest("[inert]")) continue;
    const { left, top, width, height } = face.getBoundingClientRect();
    if (!width || !height) continue;
    const dx = (pointer.clientX - left - width / 2) / width;
    const dy = (pointer.clientY - top - height / 2) / height;
    if (Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5) {
      target.x = dx * 2;
      target.y = dy * 2;
    }
  }
  for (const face of visible) {
    if (!(face instanceof HTMLElement) || !face.dataset.symbol) continue;
    const { x, y } = faces.get(face)!;
    face.style.setProperty("--look-x", x * 10 + "px");
    face.style.setProperty("--look-y", y * 9 + "px");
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
function attention() {
  const target = { x: 0, y: 0 };
  let nx = 0,
    ny = 0;
  return {
    target,
    gaze: () => {
      nx += (target.x - nx) * 0.32;
      ny += (target.y - ny) * 0.32;
      const look = lookTarget({
        nx,
        ny,
        turnProgress: 1,
        pointer: !!(target.x || target.y),
      });
      return { ...look, yaw: nx * 26 + 9, pitch: 7 - ny * 19 };
    },
  };
}
type Props = {
  photo?: string;
  color?: string | null;
  id: number;
  unread?: boolean;
  animated?: boolean;
  signal?: Signal;
};
// The portrait keeps its shape. A mark with its own outline carries the state,
// so it reads the same on photos and symbols, without color and without motion.
function Badge({ signal }: { signal: Signal }) {
  if (!signal) return null;
  return (
    <span className="signal" data-signal={signal}>
      {signal === "review" ? (
        "!"
      ) : signal === "computer" ? (
        <Monitor />
      ) : (
        <>
          <i />
          <i />
          <i />
        </>
      )}
    </span>
  );
}
export const Face = memo(function Face({
  photo,
  id,
  color,
  unread,
  animated = true,
  signal = "",
}: Props) {
  const modern = useContext(AvatarStyle);
  const still = useSyncExternalStore(subscribe, isReduced) || !animated;
  const ref = useRef<HTMLSpanElement>(null);
  const [look] = useState(attention);
  const priorUnread = useRef(unread);
  const [alert, flash] = useState(false);
  useEffect(() => {
    const newArrival = unread && priorUnread.current === false;
    priorUnread.current = unread;
    if ((signal !== "review" && !newArrival) || still) return;
    flash(true);
    const timer = setTimeout(() => flash(false), 1600);
    return () => {
      clearTimeout(timer);
      flash(false);
    };
  }, [signal, still, unread]);
  useEffect(() => {
    if (ref.current && !still) return track(ref.current, look.target);
  }, [still, look, id, photo]);
  if (photo)
    return (
      <span className="face" aria-hidden="true">
        <img
          src={photo}
          alt=""
          style={{ width: "100%", height: "100%", borderRadius: "50%" }}
        />
        <Badge signal={signal} />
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
  if (id >= 10 && id <= 12)
    return (
      <span
        ref={ref}
        className="face"
        aria-hidden="true"
        data-symbol={id}
        data-still={still || undefined}
      >
        <SymbolFace id={id} color={color} />
        <Badge signal={signal} />
      </span>
    );
  const mono = modern && id === 0;
  const fill = color ?? (mono ? "#fafafa" : colors[id % colors.length]);
  const pose = alert ? "wink" : "idle";
  return (
    <span
      className="face"
      ref={ref}
      aria-hidden="true"
      data-mono={(mono && !color) || undefined}
      data-state={pose}
    >
      <BloubBot
        shape={mono ? "circle" : shapes[id % shapes.length]}
        color={fill}
        paper={eyeColor(fill)}
        state={pose}
        fps={24}
        autoPause
        initialPhase={id * 0.71}
        gaze={!still && pose === "idle" ? look.gaze : null}
        frozenAt={still ? 0 : undefined}
      />
      <Badge signal={signal} />
    </span>
  );
});

// Our own silhouettes. Keep them clear of model and engine makers' marks, so a
// bot never looks endorsed by one.
export const symbols = ["Crown", "Screen", "Cactus"];
function SymbolFace({ id, color }: Props) {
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
      <g className="symbol-eyes">
        <g
          fill={eyeColor(id === 11 ? glass : fill)}
          transform={`rotate(-20 50 50) translate(0 ${[11, 7, 0][id - 10]})`}
        >
          <rect x="37" y="38" width="9" height="22" rx="4.5" />
          <rect x="54" y="38" width="9" height="22" rx="4.5" />
        </g>
      </g>
    </svg>
  );
}
