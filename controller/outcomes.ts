import type { Step } from "./steps.ts";

// What the chat says once something a bot prepared has really happened, such as
// “Sent the cheese essay to yourself.” Whoever confirms it saves an outcome with
// the step, in the same write, so it is there once and outlives a restart. It is
// put into words here, and no model is asked. What failed, may have gone out or
// was discarded has no outcome: its card and closing() in ui/changes.ts say that.
export type Outcome = {
  // What was done, as the first word: “Sent”.
  did: string;
  // What it is when there are too many to name each: “email”.
  thing: string;
  // “the cheese essay”, or its subject in quotes.
  what: string;
  // “yourself”, “Ana” or “3 people”. Never an address, and nobody in Bcc.
  who?: string;
};
// What the bot calls something while it prepares it, because only the
// conversation says that an email is “the cheese essay” for “Ana”.
export type Called = { what?: string; who?: string };

const list = new Intl.ListFormat("en-GB");
export const wordsOf = (text: string) =>
  text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

const most = 3;
// All of a reply's outcomes in one or two short sentences. Nothing if there is
// nothing to say.
export function acknowledged(steps: Step[] = []) {
  const groups = new Map<string, Outcome[]>();
  for (const { state, outcome } of steps)
    if (state === "done" && outcome) {
      const kind = outcome.did + " " + outcome.thing;
      groups.set(kind, [...(groups.get(kind) ?? []), outcome]);
    }
  return [...groups.values()]
    .map((all) => {
      const [{ did, thing }] = all;
      const said = all.map(({ what, who }) => {
        const told = new Set(wordsOf(what));
        return who && !wordsOf(who).every((word) => told.has(word))
          ? `${what} to ${who}`
          : what;
      });
      return new Set(said).size < all.length || all.length > most
        ? `${did} ${all.length} ${thing}s.`
        : `${did} ${list.format(said)}.`;
    })
    .join(" ");
}
