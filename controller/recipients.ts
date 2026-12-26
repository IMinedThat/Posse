import { isAddress, isSelf } from "./app-actions.ts";

// Whom an email goes to. Each box holds one line, such as
// “ana@example.com, leo@example.com”, and a single address is a line too. The
// card, Posse and what a mailbox gets are all read from it with people(), so
// none of them can count somebody the others don't.
export type Goes = "to" | "cc" | "bcc";
export const goes: Goes[] = ["to", "cc", "bcc"];
// More than anybody would read before they press Send.
export const mostPeople = 100;

// Commas, semicolons and new lines come between two people, except inside
// quotes or angle brackets. A quote that never ends keeps the rest together, and
// that can't be sent.
function pieces(text: string) {
  const all: string[] = [];
  let piece = "";
  let quoted = false;
  let inside = false;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === "<" || c === ">")) inside = c === "<";
    if (!quoted && !inside && /[,;\r\n]/.test(c)) {
      all.push(piece);
      piece = "";
    } else piece += c;
  }
  return [...all, piece].map((p) => p.trim()).filter(Boolean);
}
const some = /[^\s<>"'(),;:]+@[^\s<>"'(),;:]+/;
// “Ana <ana@example.com>” is the address in it, unless the name is another one.
// Whatever isn't clearly one address stays as it was written.
function plain(piece: string) {
  const [, name, inner] = /^([^<>]*)<\s*([^<>\s]+)\s*>$/.exec(piece) ?? [];
  if (inner && isAddress(inner)) {
    const other = some.exec(name)?.[0].toLowerCase();
    if (!other || other === inner.toLowerCase()) return inner;
  }
  const mailto = /^mailto:(.+)$/i.exec(piece)?.[1];
  return mailto && isAddress(mailto) ? mailto : piece;
}
// Everyone in a box, in the order they were written. Nobody is ever left out:
// what is no address is in the list too, and keeps the email from going out.
export const people = (text = ""): string[] =>
  pieces(text).flatMap((piece) => {
    const words = piece.split(/\s+/);
    return words.length > 1 && words.every(isAddress) ? words : plain(piece);
  });
export const asLine = (all: string[]) => all.join(", ");
// The same person, however it is written.
export const samePerson = (person: string) =>
  isSelf(person) ? "me" : person.toLowerCase();
export const everyone = (boxes: Partial<Record<Goes, string>>) =>
  goes.flatMap((box) => people(boxes[box]));

// Something copied from another program, as it belongs in a box. Nothing if
// there is no address in it, so half a word can be pasted as it is.
export function pasted(text: string) {
  const seen = text.replace(
    /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g,
    "",
  );
  const all = people(seen);
  return all.some(isAddress) ? asLine(all) : undefined;
}

// Whom the service is asked to send it to, read back from the request itself.
// Names for these boxes that aren't here count as nobody, and then it doesn't
// match what the person saw.
export function envelope(request: Record<string, unknown>) {
  const list = (...values: unknown[]): string[] =>
    values.flatMap((v) =>
      typeof v === "string"
        ? v.split(",").map((one) => one.trim())
        : Array.isArray(v)
          ? v.map(String)
          : [],
    );
  return {
    to: list(request.recipient_email, request.to, request.extra_recipients),
    cc: list(request.cc, request.cc_emails),
    bcc: list(request.bcc, request.bcc_emails),
  };
}
export const sameEnvelope = (
  a: Record<Goes, string[]>,
  b: Record<Goes, string[]>,
) =>
  goes.every(
    (box) =>
      a[box].length === b[box].length &&
      a[box].every((person, i) => person === b[box][i]),
  );
