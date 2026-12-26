// What answers in a test workspace instead of a model on this computer, so
// checks need no model files and always read the same. Never used otherwise.
import { setTimeout as delay } from "node:timers/promises";
import type { Message } from "./inference.ts";

const known: [RegExp, string][] = [
  [
    /landlord/i,
    "Dear landlord, the heating is not working. Could someone look at it this week?",
  ],
  [/city in canada/i, "Toronto"],
  [/which province/i, "Ontario"],
  [/capital of italy/i, "Rome"],
  [/capital of france/i, "Paris"],
  [/capital of japan/i, "Tokyo"],
  [/capital of spain/i, "Madrid"],
  [/capital of germany/i, "Berlin"],
  [/capital of portugal/i, "Lisbon"],
  [
    /ocean/i,
    "The ocean covers most of the planet. It is home to countless kinds of life. Its currents shape the weather everywhere.",
  ],
];
export function standInReply(messages: Message[]) {
  const asked = messages.findLast((m) => m.role === "user")?.content ?? "";
  // Shows whether a saved fact or an attached file reached the model at all.
  const seen = messages.map((m) => m.content).join(" ");
  const fact = /codename/i.test(asked)
    ? seen.match(/codename is (\w+)/i)?.[1]
    : /what city/i.test(asked)
      ? seen.match(/(\w+) is in France/)?.[1]
      : /cheapest/i.test(asked)
        ? seen.match(/\d+ USD/)?.[0]
        : /what year/i.test(asked)
          ? seen.match(/\b20\d\d(?=-)/)?.[0]
          : undefined;
  const newcomer = asked.match(/^\(You were just added\. Say hello(.*)\.\)$/);
  if (newcomer)
    return `Hey${newcomer[1].replace(" to", "")}! What are we working on?`;
  return (
    fact ??
    known.find(([question]) => question.test(asked))?.[1] ??
    "This is a stand-in answer for a check. It is long enough to read, to copy and to leave unfinished."
  );
}
export async function* standInParts(messages: Message[], signal?: AbortSignal) {
  const words = standInReply(messages).match(/\S+\s*/g) ?? [];
  const limit = process.env.TEST_REPLY_LIMIT === "1" ? 8 : Infinity;
  for (const word of words.slice(0, limit)) {
    await delay(40, undefined, { signal });
    yield word;
  }
  return words.length > limit;
}
