// What the chat shows and says about the things a bot did. A change in a
// connected app gets a card where it came up. Everything else stays in a reply's
// details.
import { apps } from "../controller/app-catalog.ts";
import { parse, plain as unformatted } from "../controller/mail-format.ts";
import { people } from "../controller/recipients.ts";
import {
  short,
  standing,
  withPerson,
  type Standing,
  type Step,
} from "../controller/steps.ts";

// Every first word in app-catalog.ts, as it is said afterwards. A change is
// something that was “sent”, and a look is something the bot did.
const made: Record<string, string> = {
  Add: "added",
  Append: "added",
  Comment: "posted",
  Complete: "completed",
  Create: "created",
  Move: "moved",
  Open: "opened",
  Overwrite: "overwritten",
  Pass: "passed on",
  Post: "posted",
  Publish: "published",
  Remember: "saved",
  Save: "saved",
  Schedule: "scheduled",
  Send: "sent",
  Share: "shared",
  Use: "used",
  Suggest: "suggested",
};
const looked: Record<string, string> = {
  Check: "Checked",
  Find: "Looked for",
  Get: "Got",
  List: "Looked at",
  Look: "Looked",
  Open: "Opened",
  Run: "Ran",
  Search: "Searched",
  Use: "Used",
};
// “Send reply with quoted thread” is a reply that was sent. How, and where it
// went, is left out.
function change(title: string) {
  const [verb, ...rest] = title.split(" ");
  if (!Object.hasOwn(made, verb)) return { thing: "change", done: "made" };
  const thing = rest
    .join(" ")
    .replace(/^(?:on )?an? /, "")
    .split(/(?:^|,? )(?:to|from|on|in|with|without|below)\b|,/)[0];
  return {
    thing: thing || (verb === "Comment" ? "comment" : "message"),
    done: made[verb],
  };
}
const many = (thing: string) =>
  thing === "person" ? "people" : thing.replace(/([^aeiou])y$/, "$1ie") + "s";
const capital = (text: string) => text[0].toUpperCase() + text.slice(1);
// What it was, and what became of it: “Email” and “sent”, “2 emails” and “sent”
// or “Email” and “may have been sent”. For one or more changes of the same kind
// that ended the same way.
function ending(steps: Step[], over: boolean) {
  const { thing, done } = change(steps[0].title);
  const stands = standing(steps[0], over);
  const several = steps.length > 1;
  return {
    // Rows, cells and text aren't counted.
    what: capital(
      several && !/s$|^text$/.test(thing)
        ? steps.length + " " + many(thing)
        : thing,
    ),
    became:
      steps[0].state === "replaced"
        ? several
          ? "older versions"
          : "older version"
        : { check: "may have been ", not: "not ", done: "", now: "" }[stands] +
          done,
  };
}
export function outcome(steps: Step[], over: boolean) {
  const { what, became } = ending(steps, over);
  if (steps[0].state !== "replaced") return what + " " + became;
  return steps.length > 1 ? steps.length + " " + became : capital(became);
}
// What an email belongs to as long as there is no mailbox for it.
const anyMail = "Email";
// The apps an email can go out from.
export const mailApps = apps.filter((app) => app.owner);
// An email looks the same with each of them, and before there is one. Anything
// else belongs to its app.
export const isMail = ({ title, service = "" }: Step) =>
  /^Send (?:email|reply)\b/.test(title) &&
  [anyMail, ...mailApps.map((app) => app.name)].includes(short(service));
// Its text is written the way emails are. One for the Drafts folder is too.
export const isLetter = (step: Step) =>
  isMail(step) ||
  (step.title === "Save draft" &&
    mailApps.some((app) => app.name === short(step.service ?? "")));
// How an email stands that is still with the person.
export const stage = (step: Step, leaving: boolean) =>
  leaving ? "Sending…" : step.result ? "Couldn’t send" : "Not sent yet";
// Where a step happened. An email without a mailbox isn't anywhere yet.
export const place = ({ service }: Step) =>
  service === anyMail ? "" : service;
// The one line a card starts with: whose it is and what became of it.
export function line(steps: Step[], over: boolean) {
  const [step] = steps;
  if (!isMail(step))
    return { name: short(step.service!), became: outcome(steps, over) };
  const { what, became } = ending(steps, over);
  return {
    name: what,
    // Not the same as one that couldn't go out.
    became: step.state === "declined" ? "Discarded" : capital(became),
  };
}

// One step, for the list in a reply's details.
export function said(step: Step, over: boolean) {
  const stands = standing(step, over);
  if (stands === "now") return step.title;
  if (step.write) return outcome([step], over);
  const [verb, ...rest] = step.title.split(" ");
  return stands === "done" && Object.hasOwn(looked, verb)
    ? [looked[verb], ...rest].join(" ")
    : step.title;
}
// Why nothing came of it.
export function unmade(step: Step, over: boolean) {
  if (standing(step, over) !== "not") return "";
  if (step.state === "declined") return "You discarded it";
  if (step.state === "late") return "Nobody answered in time";
  if (step.state === "replaced") return "A newer version took its place";
  return step.state === "failed" ? "Didn’t work" : "The reply ended first";
}

const headline =
  /^(?:subject|task|item|name|new folder|what it was for|(?:\w+ )?title|(?:file|folder) name)$/i;
const writing =
  /^(?:(?:(?:document|page) )?text|message|reply|comment|post(?! as)|update|agenda|notes?|details|(?:issue )?description|slides|rows|one “field)\b/i;
const code = /\bID\b|\bkey\b|^timestamp\b/i;
// 2026-12-29T18:00:00+01:00 is for a program.
function plain(value: string) {
  const date = /^\d{4}-\d\d-\d\dT\d\d:\d\d.*(?:Z|[+-]\d\d:?\d\d)$/.test(value)
    ? new Date(value)
    : undefined;
  return date && !Number.isNaN(+date)
    ? date.toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" })
    : value;
}
const kindOf = (name: string) =>
  code.test(name)
    ? "code"
    : headline.test(name)
      ? "head"
      : writing.test(name)
        ? "text"
        : "row";
// A change the way people know it from the app: what it is about, whom it goes
// to and the words themselves. Nothing is left out. What only a program can
// read comes last, or only in the details if an email says whom it goes to.
export function laidOut(step: Step) {
  const { service = "", asked = [] } = step;
  // Which account it is, unless the change says so itself.
  const account = asked.some(([name]) => name === "From")
    ? ""
    : service.split(" · ").slice(1).join(" · ");
  const of = (kind: string) =>
    asked
      .filter(([name]) => kindOf(name) === kind)
      .map(([name, value]) => ({
        name: name.replace(/ with UTC offset$/, ""),
        value: kind === "row" ? plain(value) : value,
      }));
  const [head, ...more] = of("head");
  const rows = of("row");
  const goes = rows.some((r) => r.name === "To");
  const from = goes ? "From" : "Account";
  return {
    head: head?.value,
    rows: [
      ...(account ? [{ name: from, value: account }] : []),
      ...rows,
      ...more,
    ],
    text: of("text").map((f) => f.value),
    codes: goes && isMail(step) ? [] : of("code"),
  };
}
// The text of an email where there is no room for bold or lists.
export const asWords = (step: Step, name: string, value: string) =>
  isLetter(step) && kindOf(name) === "text" ? unformatted(parse(value)) : value;
// Whom an email went to, short enough for one line. Hidden copies are counted
// and not named, because anyone may glance at the chat.
function whom(row: (name: string) => string | undefined) {
  const [to, cc, bcc] = ["To", "Cc", "Bcc"].map((name) => people(row(name)));
  const [first, ...others] = [...to, ...cc];
  return [
    first &&
      (to.length ? "" : "Cc ") +
        first +
        (others.length ? " +" + others.length : ""),
    bcc.length && bcc.length + " Bcc",
  ]
    .filter(Boolean)
    .join(", ");
}
// What tells it apart from others like it, on the one line it leaves behind. An
// email says whom it goes to and what it is about, unless it shares that line.
export function gist(step: Step, shared = false) {
  const { head, rows, text } = laidOut(step);
  const row = (name: string) => rows.find((r) => r.name === name)?.value;
  if (isMail(step)) {
    const goes = whom(row);
    const about =
      (goes && shared) || (row("To") && !head)
        ? ""
        : head || asWords(step, "Text", text[0] ?? "");
    return [goes, about].filter(Boolean).join(" · ");
  }
  return (
    row("To") || head || row("Email") || asWords(step, "Text", text[0] ?? "")
  );
}

// Whether the chat shows it by itself: a change that waits for a yes, and
// afterwards what became of it. Something that was only tried isn't news.
const shown = (step: Step, over: boolean) =>
  (step.write || (step.state === "asks" && !over)) &&
  !!step.service &&
  (!!step.ask || !(standing(step, over) === "now" || step.state === "failed"));
export type Part = { text: string } | { steps: Step[] };
// A reply in the order it happened: words, and the changes made between them.
export function parts(
  { text, steps = [] }: { text: string; steps?: Step[] },
  over: boolean,
) {
  const all: Part[] = [];
  let from = 0;
  function words(to: number) {
    const said = text
      .slice(from, to)
      .replace(/^\s*\n/, "")
      .trimEnd();
    if (said) all.push({ text: said });
    from = to;
  }
  for (const step of steps.filter((s) => shown(s, over))) {
    // It never cuts into a paragraph. Whatever follows a step starts a new one.
    const at = step.at ?? 0;
    const next = text.indexOf("\n\n", at);
    const whole = !at || /\n\s*$/.test(text.slice(0, at));
    words(Math.max(from, whole ? at : next < 0 ? text.length : next));
    const last = all.at(-1);
    const before = last && "steps" in last ? last.steps : undefined;
    // Ten new tasks in a row are one line.
    if (
      before &&
      standing(step, over) !== "now" &&
      standing(step, over) === standing(before[0], over) &&
      (step.state === "replaced") === (before[0].state === "replaced") &&
      step.title === before[0].title &&
      step.service === before[0].service
    )
      before.push(step);
    else all.push({ steps: [step] });
  }
  words(text.length);
  return all;
}

// These ended without the answer they should have had.
const unanswered = new Set([
  "interrupted",
  "expired",
  "cancelled",
  "denied",
  "error",
]);
const list = new Intl.ListFormat("en-GB");
// The line below a reply that is over: why it has no answer, and what only the
// person can check. The changes themselves are on their cards.
export function closing(steps: Step[] = [], status: string, why: string) {
  const changes = steps.filter((step) => step.write && step.service);
  const of = (kind: Standing) =>
    changes.filter((step) => standing(step, true) === kind);
  const check = [...new Set(of("check").map((s) => short(s.service!)))];
  // With only the answer missing, trying again would do it all twice.
  const again =
    !(of("done").length || changes.some(withPerson)) ||
    !!check.length ||
    changes.some((step) => ["going", "asks", "over"].includes(step.state));
  // Something to check matters more than why.
  if (check.length)
    return {
      text:
        (status === "cancelled" && why ? why + ". " : "") +
        `Check ${list.format(check)} before you try again.`,
      again,
    };
  // How to try again comes after the first sentence.
  const text = again ? why : why.replace(/\. .*$/s, ".");
  return { text: unanswered.has(status) ? text : "", again };
}
