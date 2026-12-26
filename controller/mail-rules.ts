import { addressProblem, isSelf } from "./app-actions.ts";
import {
  goes,
  mostPeople,
  people,
  samePerson,
  type Goes,
} from "./recipients.ts";

// What an email on a card needs before it can go out. The card and Posse both go
// by this, so they never say something different about the same email.
export type Box = Goes | "subject" | "body";
// Nothing is ever cut off. Too long a list is kept on the card too, so it is
// still there when the card says so.
const most: Record<Box, number> = {
  to: 4000,
  cc: 4000,
  bcc: 4000,
  subject: 1000,
  body: 16000,
};
export function tooLong(box: Box, text: string) {
  if (text.length <= most[box]) return "";
  return box === "body"
    ? "This email is too long. Shorten it to 16,000 characters."
    : box === "subject"
      ? "This subject is too long. Shorten it to 1,000 characters."
      : "These are too many addresses for one email. Take some out.";
}
// What keeps an email from going out, in the order it is read. Its card shows
// this next to each box, and Posse goes by the same before it sends anything.
export type Problem = { box: Box; text: string };
export function problemsWith(
  boxes: Partial<Record<Box, string>>,
  // Only a new email can go to the person themselves.
  self: boolean,
) {
  const { subject, body } = boxes;
  const all: Problem[] = [];
  const add = (box: Box, text: string) =>
    void (text && all.push({ box, text }));
  if (subject !== undefined)
    add(
      "subject",
      subject.trim() ? tooLong("subject", subject) : "Add a subject.",
    );
  // Each person gets it once, in whichever box they are.
  const seen = new Set<string>();
  for (const box of goes) {
    const text = boxes[box];
    if (text === undefined) continue;
    const list = people(text);
    const wrong = () => {
      if (!list.length) return box === "to" ? addressProblem("") : "";
      for (const one of list) {
        const why = self && isSelf(one) ? "" : addressProblem(one);
        // Which of them it is only has to be said if there are several.
        if (why) return (list.length > 1 ? `“${one}”: ` : "") + why;
        if (seen.has(samePerson(one)))
          return `${one} is on this email twice. Take one of them out.`;
        seen.add(samePerson(one));
      }
      return seen.size > mostPeople
        ? `One email goes to ${mostPeople} people at most. Take some out.`
        : "";
    };
    add(box, tooLong(box, text) || wrong());
  }
  if (body !== undefined)
    add("body", body.trim() ? tooLong("body", body) : "Write the email first.");
  return all;
}
