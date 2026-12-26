import type { FaceProps } from "./avatar.tsx";

// One mapping from what happens on a call to what it says and how the bot looks,
// so a failure, an interruption and a stop never look like each other.
export type Phase =
  // Before the first call on a route, while it says where the words go.
  | "asking"
  | "connecting"
  | "listening"
  | "hearing"
  | "thinking"
  | "speaking"
  | "failed";
export type CallMoment = {
  phase: Phase;
  muted?: boolean;
  // Something else needs the person first.
  review?: boolean;
  // Its own chat isn't open.
  away?: boolean;
  // A request waits for a form, which only the chat can show.
  form?: boolean;
  // The microphone went away.
  deaf?: boolean;
  // Posse itself can't be reached.
  lost?: boolean;
  // The person just talked over the bot, or told it to stop.
  stopped?: boolean;
};
export function callState(now: CallMoment): {
  status: string;
  look: Phase | "muted" | "deaf";
  face: Pick<FaceProps, "feeling" | "signal" | "acknowledging">;
} {
  const { phase, muted, review, away, form, deaf, lost, stopped } = now;
  const open = phase === "listening" || phase === "hearing";
  const calm = { signal: "" } as const;
  const say = (
    status: string,
    face: Pick<FaceProps, "feeling" | "signal" | "acknowledging"> = calm,
    look: Phase | "muted" | "deaf" = phase,
  ) => ({ status, look, face: { ...calm, ...face } });
  if (phase === "failed") return say("Couldn’t start", { feeling: "stuck" });
  if (phase === "asking")
    return say(away ? "Open the chat to start" : "Before you talk");
  if (phase === "connecting") return say("Connecting…");
  if (away && form) return say("Open the chat to continue");
  if (review) return say("Waiting for your OK");
  // The bot may still be talking, which goes on without a microphone.
  if (deaf && open) return say("Can’t hear you", { feeling: "stuck" }, "deaf");
  // Cut off from outside. That is nobody's mistake.
  if (lost && phase !== "speaking")
    return say("Reconnecting…", { feeling: "interrupted" }, "deaf");
  if (muted && open) return say("Muted", calm, "muted");
  if (phase === "thinking") return say("Thinking", { signal: "working" });
  if (phase === "speaking") return say("Speaking", { feeling: "talking" });
  return stopped && phase === "listening"
    ? say("Stopped", { feeling: "listening", acknowledging: true })
    : say("Listening", { feeling: "listening" });
}
