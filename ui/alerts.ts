// Which news becomes a Mac notification. The window decides, so muted bots,
// pauses and what is on screen count the same way as everywhere else in Posse.
// A notification names the bot and nothing that was said.
export type News = "reply" | "ask" | "failed";
export const wording = (name: string, news: News) =>
  // One line, and never more than a name.
  name
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    .trim()
    .slice(0, 60) +
  {
    reply: " replied",
    ask: " needs your answer",
    failed: " couldn’t finish",
  }[news];
export function shouldAlert(state: {
  on: boolean;
  pausedUntil: number;
  // Posse is the window in front.
  focused: boolean;
  muted: boolean;
  now?: number;
}) {
  return (
    state.on &&
    !state.focused &&
    !state.muted &&
    !(state.pausedUntil > (state.now ?? Date.now()))
  );
}
// Anything else, such as a stop, is not worth a notification.
export const kindOf = (event: string): News | undefined =>
  /review|approval|^ok$/i.test(event)
    ? "ask"
    : ["error", "interrupted", "expired"].includes(event)
      ? "failed"
      : ["done", "saved", "written"].includes(event)
        ? "reply"
        : undefined;

// The Mac window. Browsers use their own notifications instead.
type Native = {
  invoke: <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
};
export const native = () =>
  typeof window === "undefined"
    ? undefined
    : (window as unknown as { __TAURI_INTERNALS__?: Native })
        .__TAURI_INTERNALS__;
