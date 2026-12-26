import { isSelf, type AppAction } from "./app-actions.ts";
import { boxes, type Draft } from "./drafts.ts";
import type { Tool } from "./inference.ts";
import { wordsOf, type Called, type Outcome } from "./outcomes.ts";

// What the chat calls an email once it went out.
// A few plain words. A sentence, an address or a link is something else.
function phrase(value: unknown) {
  if (typeof value !== "string") return "";
  const text = value.trim().replace(/[.!,]+$/, "");
  return text.length <= 60 &&
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N} '’“”&,.-]*$/u.test(text) &&
    !/[\p{L}\p{N}]\.[\p{L}\p{N}]/u.test(text) &&
    !/[.!?] /.test(text) &&
    wordsOf(text).length <= 8
    ? text
    : "";
}
// It has to fit behind “Sent”, and only Posse says what became of it.
const thing = /^(?:the|your|an?) \S/i;
const claims =
  /\b(?:is|are|was|were|has|have|had|will|sent|delivered|received|arrived|opened)\b/i;
// What a bot called it, as far as that can be used. A name has to be one the
// person used. `said` is what they wrote.
export function called(what: unknown, who: unknown, said: string): Called {
  const name = phrase(what);
  const goes = phrase(who);
  const known = new Set(wordsOf(said));
  const small = new Set(["and", "the", "your", "s"]);
  const names = wordsOf(goes).filter((word) => !small.has(word));
  return {
    ...(thing.test(name) &&
      !claims.test(name) && { what: name[0].toLowerCase() + name.slice(1) }),
    ...(names.length > 0 &&
      names.every((word) => known.has(word)) && { who: goes }),
  };
}
// The same tool, which also asks what the person would call it. Only Posse hears
// that, so the tool itself never does.
export function naming(tool: Tool, said: () => string): Tool {
  const apart = ({
    called: what,
    called_who: who,
    ...args
  }: Record<string, unknown>) => ({ args, name: called(what, who, said()) });
  return {
    ...tool,
    parameters: {
      ...tool.parameters,
      properties: {
        ...tool.parameters.properties,
        called: {
          type: "string",
          description:
            "For an email: what the person would call it, in two to five English words that start with “the” or “your”, such as “the cheese essay” or “your answer about Tuesday”. Posse says it once they sent it. Never an address, or anyone in Bcc",
        },
        called_who: {
          type: "string",
          description:
            "For an email: who it goes to, the way you would say it to the person, such as “Ana” or “your sister”. Only if they called them that. Never an address, or anyone in Bcc",
        },
      },
    },
    about(given) {
      const { args, name } = apart(given);
      return {
        ...tool.about(args),
        ...(Object.keys(name).length > 0 && { called: name }),
      };
    },
    run: (given, ...rest) => tool.run(apart(given).args, ...rest),
  };
}

// Everyone in one box. It can hold one address, several or a list of them.
const each = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap(each)
    : typeof value === "string"
      ? value
          .split(/[,;\n]/)
          .map((one) => (/<([^<>]+)>/.exec(one)?.[1] ?? one).trim())
          .filter(Boolean)
      : [];
const hidden = /bcc/i;
const visible = /^(?:to|cc)(?:_|$)|recipient/i;
const within = (args: Record<string, unknown>, box: RegExp) => [
  ...new Set(
    Object.entries(args)
      .filter(([key]) => box.test(key) && (box === hidden || !hidden.test(key)))
      .flatMap(([, value]) => each(value))
      .map((one) => one.toLowerCase()),
  ),
];
const same = (a: string[], b: string[]) =>
  a.length === b.length && a.every((one) => b.includes(one));
// Words that say nothing about which email it is.
const plain = new Set(
  "your this that with from about email mail message note reply answer draft".split(
    " ",
  ),
);
// Whether what the bot called it still fits the words that really went out.
function fits(what: string, before: string, now: string) {
  if (before === now) return true;
  const telling = wordsOf(what).filter((w) => w.length > 3 && !plain.has(w));
  const [was, is] = [before, now].map((text) => new Set(wordsOf(text)));
  return (
    telling.some((word) => is.has(word)) &&
    !telling.some((word) => was.has(word) && !is.has(word))
  );
}
// An email that went out, by the words the person sent and not by the bot's.
export function emailOutcome(
  { args, written }: Pick<Draft, "args" | "written">,
  action: AppAction,
  name: Called = {},
  // The mailbox's own address, if it is known.
  own?: string,
): Outcome {
  const { subject, body } = boxes(action);
  const first: Draft["args"] = written ?? args;
  const text = (from: Draft["args"]) =>
    [subject, body].map((key) => (key && from[key]) || "").join("\n");
  const secret = within(args, hidden);
  const goes = within(args, visible);
  const mine = goes.filter(
    (one) => isSelf(one) || one === own?.trim().toLowerCase(),
  );
  // Nobody the others can't see is named, not even by the bot.
  const parts = secret.flatMap((one) =>
    wordsOf(one.split("@")[0]).filter((word) => word.length > 2),
  );
  const tells = (words = "") =>
    wordsOf(words).some((word) => parts.includes(word));
  const title = (subject ? (args[subject] ?? "") : "")
    .replace(/\s+/g, " ")
    .replaceAll(/[“”]/g, "")
    .trim();
  const what =
    name.what && !tells(name.what) && fits(name.what, text(first), text(args))
      ? name.what
      : title
        ? `“${title.length > 60 ? title.slice(0, 59).trimEnd() + "…" : title}”`
        : subject
          ? "the email"
          : "your reply";
  const who =
    goes.length > 0 && mine.length === goes.length
      ? "yourself"
      : secret.length
        ? undefined
        : name.who && same(goes, within(first, visible))
          ? name.who
          : goes.length > 1
            ? goes.length + " people"
            : undefined;
  return { did: "Sent", thing: "email", what, ...(who && { who }) };
}
