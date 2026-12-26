import type { Called, Outcome } from "./outcomes.ts";

// What a bot does on the way to an answer. Every step is saved as it happens,
// so a reply that stops halfway still says what was already done.
export type State =
  // It has started. Nothing was changed.
  | "going"
  // It waits for the person's yes.
  | "asks"
  // An email on its card. The person sends or discards it whenever they like,
  // also long after the reply.
  | "draft"
  // They pressed Send and it is on its way.
  | "sending"
  // A change is on its way out. From here on only an answer can say what
  // became of it.
  | "sent"
  | "done"
  // It didn't work, and nothing was changed.
  | "failed"
  // The change went out and no clear answer came back.
  | "unsure"
  // It never got the yes it needed: the person said no, nobody answered in
  // time, or the reply ended first.
  | "declined"
  | "late"
  | "over"
  // A newer version of the email took its place.
  | "replaced";
export type Step = {
  // They are counted within one reply.
  n: number;
  // What it is, such as “Send email”.
  title: string;
  // Whose it is, as the person knows it: “Gmail”, or “Gmail · Work” where there
  // are several. Empty for something of Posse's own.
  service?: string;
  // What was asked, with the name of each box.
  asked?: [string, string][];
  write?: boolean;
  // The question that was asked about it, and why this one came up when the bot
  // normally doesn't have to ask.
  ask?: string;
  why?: string;
  // The person asked for this email themselves. Later versions of it go by that.
  // See mail-request.ts.
  requested?: boolean;
  // What an email on its card can't go out without: any mailbox at all, or a
  // new sign-in to its own. Its card has the button for that.
  needs?: "mailbox" | "signin" | null;
  // The person changed something on its card themselves.
  edited?: boolean;
  // What the bot calls it, for what the chat says once it is done.
  called?: Called;
  // It really happened. The chat says so below the reply. See outcomes.ts.
  outcome?: Outcome;
  // How much of the reply was written when it began. Only the window keeps it.
  at?: number;
  // The last card update the person saw. Supplied by the event stream.
  revision?: number;
  state: State;
  // What came back, or what went wrong.
  result?: string;
};

// What the card of an email says if the idea for it may have come from something
// the bot read. See mail-request.ts. It never names a source, because nobody
// knows which words made the difference.
export const suggestion = {
  title: "Review suggested email",
  text: "The bot read something from outside this chat before it wrote this, such as a message, a page or a file. That can influence an email, and you may not have asked for this one. Check who it goes to and what it says. It only goes out if you press Send.",
};

// Remove rows from older saved vault cards too. A live question may add
// them back only while its approval is pending in the same conversation.
export function stepForOwner(
  value: string,
  pending?: (id: string) => Step["asked"],
) {
  const step = JSON.parse(value) as Partial<Step>;
  if (step.service === "Vault") delete step.asked;
  if (step.state === "asks" && step.ask) {
    const rows = pending?.(step.ask);
    if (rows) step.asked = rows;
  }
  return JSON.stringify(step);
}

// Each event says what is new about one step. Several can go on at once.
export function stepped(
  steps: Step[] = [],
  event: string,
  place?: number | { at: number; revision: number },
): Step[] {
  const { at, revision } =
    typeof place === "object" ? place : { at: place, revision: undefined };
  const news: Partial<Step> & { n: number } = JSON.parse(event);
  const before = steps.find((s) => s.n === news.n);
  return [
    ...steps.filter((s) => s !== before),
    {
      title: "",
      state: "going" as const,
      at,
      ...before,
      ...news,
      ...(before?.service === "Vault" &&
        news.state !== "asks" && { asked: undefined }),
      ...(revision !== undefined && { revision }),
    },
  ].sort((a, b) => a.n - b.n);
}

// How a step stands, for a person. Once its reply is over nobody waits for it
// anymore: a change that had gone out may have been made, and anything else
// didn't happen. Only an email on its card goes on without the reply.
export type Standing = "now" | "done" | "check" | "not";
export function standing(step: Step, over: boolean): Standing {
  const { state } = step;
  if (state === "done") return "done";
  if (state === "unsure") return "check";
  if (state === "sent") return over ? "check" : "now";
  if (withPerson(step)) return "now";
  return ["going", "asks"].includes(state) && !over ? "now" : "not";
}
// An email that waits for them, or that they are sending.
export const withPerson = ({ state }: Step) =>
  state === "draft" || state === "sending";

// What a bot hears about a reply of its own that didn't finish. It goes along
// as a note from Posse, so it only has names from Posse and the person. What
// was written or found could be someone else's words.
export function alreadyMade(steps: Step[]) {
  const made = steps.flatMap((step) => {
    const how = { done: "done", check: "not confirmed", now: "", not: "" }[
      standing(step, true)
    ];
    return step.write && how
      ? `“${step.title}”${step.service ? " in " + step.service : ""}, ${how}`
      : [];
  });
  return made.length
    ? `Before that you made these changes: ${made.join("; ")}. Don’t repeat one just because the request comes again. Say what is already done and ask whether they want it once more. One that isn’t confirmed may have gone through, so they should check it first.`
    : "";
}

const quiet = (text: string) => text.replace(/…$/, "").trim();
// Between its steps.
export const thinking = "Thinking";
export const writing = "Writing a reply";
// What the chat says while a bot uses something. Which account it is, only the
// details say.
export const doingWith = (tool?: {
  service: string;
  write?: boolean;
  shows?: boolean;
  step?: string;
}) =>
  tool?.step ??
  (tool?.service
    ? (tool.write || tool.shows ? "Using " : "Checking ") +
      short(tool.service) +
      "…"
    : "Working…");
// Anyone may glance at the list of bots, so a row leaves out whose it is and
// where it goes.
export const short = (label: string) => quiet(label.split(" · ")[0]);

// Progress events may name a page title, form label or typed value. Keep the
// kind of step and drop whatever it was applied to.
export function action(detail = "", computer = false) {
  const text = quiet(detail);
  if (!computer) {
    const tool = /^Reading ([\w-]{1,60})$/.exec(text);
    if (tool) return "Reading " + tool[1].replace(/[_-]+/g, " ");
    return text.length <= 72 ? text : "Working";
  }
  if (/^Filling /.test(text)) return "Filling in a field";
  if (/^Checking controls/.test(text)) return "Checking the page";
  const open = /^Opening (.+)$/.exec(text)?.[1];
  if (open)
    return /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(open)
      ? "Opening " + open
      : /^(?:the |a )?(?:browser|chrome|chromium|editor|mousepad|calculator|file manager|files|terminal)$/i.test(
            open,
          )
        ? "Opening " + open
        : "Opening a page";
  return /^(?:Step \d+ of \d+|Using Calculator|Typing in a new editor tab|Preparing a local draft|Moving through the browser|Checking the active window|Reading the screen and preparing a reply|Connecting to the desktop|Starting computer)$/.test(
    text,
  )
    ? text
    : "Using the computer";
}
