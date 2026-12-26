import type { Feeling } from "./presence.ts";

// How a portrait holds its head. Every move is our own, written as key poses.
export type Mood = "" | "working" | "thinking" | Feeling;
type Pose = [at: number, yaw: number, pitch: number, tilt: number];
type Move = { length: number; poses: Pose[] };

// Awake but unoccupied: head tipped, eyes up and to one side, and still.
export const rest = { yaw: 21, pitch: 19, tilt: -13 };

// Reads three short lines, then looks up to think about them.
const reading: Move = {
  length: 6.4,
  poses: [
    [0, -20, -8, 5],
    [0.9, 18, -8, 2],
    [1.2, -20, -14, 5],
    [2.1, 18, -14, 2],
    [2.4, -20, -20, 5],
    [3.3, 18, -20, 2],
    [3.9, 14, 21, -10],
    [5.6, 20, 23, -12],
    [6.4, -20, -8, 5],
  ],
};
const moves: Move[] = [
  reading,
  // Checks one side, then the other, then holds still.
  {
    length: 7,
    poses: [
      [0, 0, 4, 0],
      [0.7, -26, 2, -9],
      [2, -24, -10, -7],
      [2.8, 25, 3, 9],
      [4.2, 22, -11, 7],
      [5, 0, 4, 0],
      [7, 0, 4, 0],
    ],
  },
  // Leans in and sways over the work.
  {
    length: 5.2,
    poses: [
      [0, -9, -19, 9],
      [1.3, 9, -17, -8],
      [2.6, -7, -20, 8],
      [3.3, 0, 12, 0],
      [4.2, 5, 14, -3],
      [5.2, -9, -19, 9],
    ],
  },
];
// Follows its own words across, dipping at each one, then drops a line.
const writing: Move = {
  length: 2.6,
  poses: [
    [0, -17, -13, 7],
    [0.35, -8, -19, 6],
    [0.6, -4, -13, 4],
    [0.95, 5, -19, 2],
    [1.2, 9, -13, 1],
    [1.55, 17, -19, -1],
    [1.9, 17, -10, -1],
    [2.6, -17, -13, 7],
  ],
};
// The familiar first sweep, then a look up and a short second pass. All
// three beats return to the same point so a long task can loop smoothly.
const focused: Move = {
  length: 8.6,
  poses: [
    [0, 0, -5, 0],
    [0.38, -18, -7, -3],
    [1.41, 19, -8, 4],
    [1.88, 19, -8, 4],
    [2.6, 0, -5, 0],
    [3.05, 9, 15, -7],
    [3.8, 12, 16, -9],
    [4.15, -8, 12, -5],
    [4.74, -9, 11, -4],
    [5.2, 0, -5, 0],
    [5.63, -16, -8, 5],
    [6.4, 15, -9, -3],
    [6.66, -15, -16, 6],
    [7.58, 16, -16, -1],
    [7.93, 16, -14, -1],
    [8.6, 0, -5, 0],
  ],
};
// Look up, hold a thought, then dip back toward the work.
const pondering: Move = {
  length: 4.8,
  poses: [
    [0, -5, -7, 4],
    [0.56, -19, 14, -8],
    [1.37, -15, 17, -10],
    [1.72, 11, 16, -6],
    [2.5, 14, 13, -3],
    [3.1, 4, -12, 6],
    [3.45, 4, -5, 3],
    [4.8, -5, -7, 4],
  ],
};
// The eyes lead the turn. Pause briefly, then double back for a closer look.
const searching: Move = {
  length: 4.4,
  poses: [
    [0, -18, 5, -6],
    [0.42, 21, 4, -1],
    [0.7, 22, 2, 8],
    [1.3, 20, -10, 6],
    [1.98, -16, -12, -4],
    [2.36, -19, -11, -7],
    [2.68, -1, -12, -3],
    [2.96, -15, -10, -6],
    [3.48, -16, -9, -5],
    [4.4, -18, 5, -6],
  ],
};
// Turn from one teammate to another and nod to each.
const coordinating: Move = {
  length: 4,
  poses: [
    [0, -21, 6, -6],
    [0.35, -20, -10, -3],
    [0.65, -20, 6, -5],
    [1.24, -18, 4, -5],
    [2, 21, 6, 6],
    [2.35, 20, -10, 3],
    [2.65, 20, 6, 5],
    [3.24, 18, 4, 5],
    [4, -21, 6, -6],
  ],
};
export const ease = (x: number) => x * x * (3 - 2 * x);
// From resting to looking at someone, and back. The head starts gently, lands
// without overshooting and turns around smoothly when they leave halfway. It
// comes up in about a third of a second and settles back a little slower. The
// result is exact for any step, so dropped frames don't change the way.
export function approach(
  { near, speed }: { near: number; speed: number },
  attending: boolean,
  seconds: number,
) {
  const goal = attending ? 1 : 0,
    pull = attending ? 16 : 11;
  const off = near - goal;
  const push = (speed + pull * off) * seconds,
    left = Math.exp(-pull * seconds);
  return {
    near: goal + (off + push) * left,
    speed: (speed - pull * push) * left,
  };
}

export function work(seed: number, seconds: number) {
  return play(moves[seed % moves.length], seed, seconds);
}
function play({ length, poses }: Move, seed: number, seconds: number) {
  // Bots that start together should not move in step.
  const t = (seconds + seed * 1.7) % length;
  const next = poses.findIndex((p) => p[0] > t);
  const [from, to] = [poses[next - 1], poses[next]];
  const k = ease((t - from[0]) / (to[0] - from[0]));
  const at = (i: 1 | 2 | 3) => from[i] + (to[i] - from[i]) * k;
  return {
    yaw: at(1),
    pitch: at(2),
    tilt: at(3),
  };
}

// Where the head goes for a mood, given how long the mood has lasted.
export function act(
  mood: Mood,
  seed: number,
  seconds: number,
  since: number,
  inline = false,
) {
  if (inline && mood !== "focused") {
    since = since * 1.12 + 0.84;
    seconds = seconds * 1.12 + 0.84;
  }
  switch (mood) {
    case "focused":
      return play(focused, 0, since);
    case "pondering":
      return play(pondering, seed, since);
    case "searching":
      return play(searching, seed, since);
    case "reading":
      return play(reading, seed, since);
    case "coordinating":
      return play(coordinating, seed, since);
    case "working":
      return work(seed, seconds);
    case "writing":
      return play(writing, seed, seconds);
    case "asleep":
      // Chin down, rising a little with each breath.
      return {
        yaw: 6,
        pitch: -20,
        tilt: 11 + Math.sin(since * 1.7) * 1.5,
      };
    case "listening":
      // Faces the person and barely moves.
      return {
        yaw: 5 * Math.sin(since * 0.9),
        pitch: 5,
        tilt: 6 * Math.sin(since * 0.55),
      };
    case "talking":
      // A small bob for each few syllables, with the head swinging slowly.
      return {
        yaw: 7 * Math.sin(since * 1.6),
        pitch: 4 + 5 * Math.sin(since * 7.4) * Math.sin(since * 1.1),
        tilt: 4 * Math.sin(since * 1.9),
      };
    case "stuck": {
      // Looks for the answer on both sides, then waits for help.
      const search = Math.max(0, 1 - Math.max(0, since - 4) / 2);
      const side = Math.sin(since * 2.3) * search;
      return {
        yaw: 23 * side,
        pitch: 7,
        tilt: 13 * side + 12 * (1 - search),
      };
    }
    case "interrupted": {
      // Looks up once to see what happened, then waits with a level head.
      const lift = Math.sin(Math.min(1, since / 1.8) * Math.PI);
      return { yaw: 0, pitch: 3 + 9 * lift, tilt: 0 };
    }
    default:
      return rest;
  }
}
// How long a face goes on moving after its bot has stopped. Then it holds still.
export const settling: Partial<Record<Mood, number>> = {
  stuck: 6400,
  interrupted: 2200,
};

// A second clock follows the whole job. Changing tools redirects the gaze
// without interrupting a turn mid-roll.
type Accent = [
  seconds: number,
  width: number,
  height: number,
  tilt: number,
  roll?: number,
];
const beats: Accent[] = [
  [0, 1, 1, 0],
  [0.32, 1.07, 1.2, -5],
  [0.86, 1, 1.04, -2],
  [1.12, 1.09, 0.51, 8],
  [1.58, 1.09, 0.51, 8],
  [1.94, 0.94, 1.21, -4],
  [2.38, 1, 1, 0],
  // Wind down, tumble upwards, and rebound from below.
  [2.82, 1, 0.92, 3, 0.08],
  [2.98, 0.92, 1.24, -4, -0.23],
  [3.1, 1, 0.8, -10, -1],
  [3.24, 0.91, 1.26, -8, -1.87],
  [3.45, 1.02, 0.93, -3, -2.06],
  [3.68, 1, 1, 0, -2],
  [4.65, 1, 1, 0, -2],
  [4.88, 1.03, 0.6, -13, -2],
  [5.44, 1.03, 0.6, -13, -2],
  [5.83, 0.91, 1.2, 7, -2],
  [6.67, 1, 1, 5, -2],
  [6.91, 1, 1, 2, -2],
  [7.25, 1, 1, -2, -2],
  [8.48, 1, 1, 0, -2],
  [8.71, 1.14, 0.55, 11, -2],
  [9.32, 1.14, 0.55, 11, -2],
  [9.58, 1.04, 1.23, -8, -2],
  [10.05, 1, 1, 0, -2],
  [11, 1, 1, 0, -2],
];
export function expressionAt(seconds: number, inline: boolean, seed = 0) {
  // The small face keeps its opening sweep. The two rhythms drift apart
  // even when both portraits are reading or writing the very same words.
  const elapsed = inline ? Math.max(0, seconds - 2.6) * 1.17 : seconds;
  const time = elapsed * (1 + (seed % 5) * 0.027);
  const length = beats[beats.length - 1][0];
  const t = time % length;
  const i = beats.findIndex(([at]) => at > t);
  const a = beats[i - 1],
    b = beats[i];
  const k = ease((t - a[0]) / (b[0] - a[0]));
  const mix = (index: 1 | 2 | 3 | 4) => {
    const from = a[index] ?? 0;
    return from + ((b[index] ?? 0) - from) * k;
  };
  const direction =
    (Math.floor(time / length) % 2 ? -1 : 1) * (inline ? -1 : 1);
  const travel = mix(4);
  return {
    width: mix(1),
    height: mix(2),
    tilt: mix(3) * direction,
    lift: travel < -1 ? travel + 2 : travel,
  };
}
