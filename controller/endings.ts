// Why a reply ended without an answer. One of these is saved with it, so the
// chat, the bot's row and its face say the same thing.
export type Reason =
  | "time"
  | "limit"
  | "signin"
  | "model"
  | "busy"
  | "help"
  | "stopped"
  | "restart"
  | "unconfirmed"
  | "unknown";
export const endings: Record<
  Reason,
  {
    // On the bot's row while its chat is closed.
    label: string;
    // In the chat, unless there is something more exact to say.
    text: string;
    // Only the person can put it right, so the bot asks for attention.
    yours?: true;
  }
> = {
  time: {
    label: "Ran out of time",
    text: "This took too long, so Posse ended it. Try again, or ask for a smaller part.",
  },
  limit: {
    label: "Reached a limit",
    text: "The plan or key for this bot has reached its limit. Try again later, or choose another model.",
    yours: true,
  },
  signin: {
    label: "Check its account",
    text: "This bot’s account needs a new sign-in or key. Fix it in Settings, under Accounts, then resend.",
    yours: true,
  },
  model: {
    label: "Needs another model",
    text: "This model isn’t available to you. Choose another from the model menu, then resend.",
    yours: true,
  },
  busy: {
    label: "Service didn’t answer",
    text: "This bot’s AI service isn’t answering right now. Try again in a moment.",
  },
  help: {
    label: "Needs your help",
    text: "This can’t go on without you. Check what the bot needs, then try again.",
    yours: true,
  },
  stopped: { label: "", text: "Cancelled" },
  restart: {
    label: "Reply interrupted",
    text: "Posse closed before this was finished. Try again if you still need it.",
  },
  unconfirmed: {
    label: "Not sure it worked",
    text: "One change couldn’t be confirmed. Check it before you try again.",
    yours: true,
  },
  unknown: {
    label: "Couldn’t reply",
    text: "This reply didn’t finish, and Posse couldn’t tell why. Try again, or choose another model.",
  },
};

// What it says is safe to show in the chat.
export class ReplyError extends Error {
  constructor(
    readonly reason: Reason,
    text = endings[reason].text,
  ) {
    super(text);
  }
}
// Whatever went wrong, as one of the reasons. The words of an unexpected error
// stay out of the chat.
export function ended(e: unknown): ReplyError {
  if (e instanceof ReplyError) return e;
  // A time limit of Posse's own.
  if (e instanceof Error && e.name === "TimeoutError")
    return new ReplyError("time");
  // Nobody answered, or the line went dead halfway.
  if (e instanceof TypeError && /^(?:fetch failed|terminated)$/.test(e.message))
    return new ReplyError("busy");
  return new ReplyError("unknown");
}
// What a service means by refusing a request.
export const refusedWith = (status = 0) =>
  new ReplyError(
    status === 401 || status === 403
      ? "signin"
      : status === 404
        ? "model"
        : status === 402 || status === 429
          ? "limit"
          : status >= 500
            ? "busy"
            : "unknown",
  );
