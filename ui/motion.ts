import type { Feeling } from "./presence.ts";

// How a portrait holds its head. Every move is our own, written as key poses.
export type Mood = "" | "working" | "thinking" | Feeling;
type Pose = [at: number, yaw: number, pitch: number, tilt: number];
type Move = { length: number; poses: Pose[]; spin?: [number, number] };

// Awake but unoccupied: head tipped, eyes up and to one side, and still.
export const rest = { yaw: 21, pitch: 19, tilt: -13 };

const moves: Move[] = [
  // Reads three short lines, then looks up to think about them.
  {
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
  },
  // Checks one side, then the other, and turns around once.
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
    spin: [5.1, 6.4],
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
export const ease = (x: number) => x * x * (3 - 2 * x);

export function work(seed: number, seconds: number) {
  return play(moves[seed % moves.length], seed, seconds);
}
function play({ length, poses, spin }: Move, seed: number, seconds: number) {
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
    spin:
      spin && t > spin[0] && t < spin[1]
        ? 360 * (1 - ease((t - spin[0]) / (spin[1] - spin[0])))
        : 0,
  };
}

// Where the head goes for a mood, given how long the mood has lasted.
export function act(mood: Mood, seed: number, seconds: number, since: number) {
  const still = { ...rest, spin: 0 };
  switch (mood) {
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
        spin: 0,
      };
    case "listening":
      // Faces the person and barely moves.
      return {
        yaw: 5 * Math.sin(since * 0.9),
        pitch: 5,
        tilt: 6 * Math.sin(since * 0.55),
        spin: 0,
      };
    case "talking":
      // A small bob for each few syllables, with the head swinging slowly.
      return {
        yaw: 11 * Math.sin(since * 1.6),
        pitch: 4 + 7 * Math.sin(since * 6.4) * Math.sin(since * 1.1),
        tilt: 6 * Math.sin(since * 1.9),
        spin: 0,
      };
    case "stuck": {
      // Looks for the answer on both sides, then waits for help.
      const search = Math.max(0, 1 - Math.max(0, since - 4) / 2);
      const side = Math.sin(since * 2.3) * search;
      return {
        yaw: 23 * side,
        pitch: 7,
        tilt: 13 * side + 12 * (1 - search),
        spin: 0,
      };
    }
    default:
      return still;
  }
}
