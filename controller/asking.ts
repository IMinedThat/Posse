import { nextWall, tooLate, type Proposal } from "./actions.ts";
import { ConnectionError } from "./native.ts";

// What a message asks a bot for, and what a model made of it. Nothing here
// reads or saves anything.
export const home = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
// "Do you remember…" is a question, not something to keep.
export function asksToRemember(message: string) {
  const s = message.replace(
    /\b(?:do|did|can|could|don['’]?t|didn['’]?t|can['’]?t|cannot|couldn['’]?t) (?:you|i|we|they|he|she) (?:still |even |ever |not )?remember\b|\bi (?:still |can(?:no|['’])t |don['’]t |do not )?(?:remember|forgot)\b|\bremember when\b|\bremember to\b/gi,
    " ",
  );
  return /\bremember\b|\b(?:don['’]?t|do not|never) forget (?!to\b)|\bkeep (?:that |this |it )?in mind\b|\b(?:make|take) (?:a )?note\b|\bnote (?:that|down)\b|\bmemori[sz]e\b|\b(?:save|add|put|store|update|change|correct|fix)\b.{0,60}\b(?:memory|memories|what you know about me)\b|\b(?:recuerda|acu[eé]rdate|no olvides|ten en cuenta|merk dir|souviens[- ]toi|retiens|ricorda|lembra)\b/i.test(
    s,
  );
}
// A draft is an email on its card. Someone who wants it in the Drafts folder of
// their mailbox says so.
export const asksForFolder = (message: string) =>
  /\b(?:save|store)\b.{0,60}\bdrafts?\b|\b(?:add|keep|leave|move|put)\b.{0,60}\b(?:in|into|to)\b.{0,20}\bdrafts\b|\bdrafts folder\b|\b(?:in|into|to) (?:(?:my|the|its|gmail(?:['’]s)?|outlook(?:['’]s)?) )*drafts\b|\b(?:borradores|entwürfen?|brouillons|bozze|rascunhos)\b/i.test(
    message,
  );
// The bots a message names, whole words only. "Scout" is also AI Scout.
export function named<T extends { name: string }>(message: string, bots: T[]) {
  const said =
    " " + message.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ") + " ";
  return bots.filter((b) => {
    const name = b.name
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
    return (
      name &&
      (said.includes(` ${name} `) ||
        (name === "ai scout" && said.includes(" scout ")))
    );
  });
}
const weekdays = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
// What a model filled in, as the same proposal a typed request makes.
export function proposed(
  args: Record<string, unknown>,
  now = new Date(),
): Proposal & { wall: string; zone: string } {
  const say = (reason: string): never => {
    throw new ConnectionError(reason);
  };
  const string = (key: string) =>
    typeof args[key] === "string" ? (args[key] as string).trim() : "";
  const prompt = string("task").replace(
    /^(?:please )?remind (?:me|them|the person|you) (?:to |that |about )?/i,
    "",
  );
  if (!prompt || prompt.length > 2000 || prompt.startsWith("/"))
    say("Say what to do, in a sentence.");
  const zone = string("time_zone") || home();
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
  } catch {
    say("Use a time zone like Europe/Madrid.");
  }
  const time = string("time");
  const at = /^(\d{1,2}):(\d\d)$/.exec(time);
  const every =
    args.every_minutes == null || args.every_minutes === ""
      ? undefined
      : Number(args.every_minutes);
  if (
    every !== undefined &&
    !(Number.isInteger(every) && every >= 1 && every <= 10080)
  )
    say("Repeat every 1 to 10080 minutes.");
  if (time && (!at || +at[1] > 23 || +at[2] > 59))
    say("Use a time like 08:30 or 19:00.");
  if (!at && every === undefined)
    say("Ask the person what time suits them. Nothing was set up.");
  const asked = (Array.isArray(args.days) ? args.days : [args.days])
    .filter((d): d is string => typeof d === "string" && !!d.trim())
    .map((d) => d.trim().toLowerCase());
  const days = new Set<number>();
  for (const d of asked) {
    const one = weekdays.findIndex((n) => d.startsWith(n.slice(0, 3)));
    if (/^(?:every ?day|daily|all)$/.test(d))
      [0, 1, 2, 3, 4, 5, 6].forEach((n) => days.add(n));
    else if (/^weekdays?$/.test(d)) [1, 2, 3, 4, 5].forEach((n) => days.add(n));
    else if (/^weekends?$/.test(d)) [0, 6].forEach((n) => days.add(n));
    else if (one >= 0) days.add(one);
    else say("Days are “every day”, or names like “monday”.");
  }
  if (every && days.size && days.size !== 7)
    say("Choose an interval without a weekday filter.");
  const date = (key: string) => {
    const s = string(key);
    if (!s) return;
    if (
      !/^20\d\d-\d\d-\d\d$/.test(s) ||
      !Number.isFinite(Date.parse(s)) ||
      new Date(s).toISOString().slice(0, 10) !== s
    )
      say("Use dates like 2027-01-31.");
    return s;
  };
  const start = date("date"),
    until = date("until");
  const p: Proposal = {
    prompt,
    time: at ? at[1].padStart(2, "0") + ":" + at[2] : "",
    days: every ? [0, 1, 2, 3, 4, 5, 6] : [...days].sort(),
    tomorrow: false,
    zone,
    ...(every && { minutes: every }),
    ...(start && { start }),
    ...(until && { until_day: until }),
    ...(args.reminder === true && { reminder: true }),
  };
  const wall = nextWall(p, now);
  if (!wall)
    say(
      tooLate(p, now)
        ? "That time has already passed. Ask which one they meant. Nothing was set up."
        : "Those dates leave no time to run. Check them with the person.",
    );
  return { ...p, wall: wall!, zone };
}
