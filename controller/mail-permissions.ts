import {
  field,
  isAddress,
  isSelf,
  onlyAddress,
  type AppAction,
} from "./app-actions.ts";

// What the person decided about the emails of one bot. Every email waits for
// Send, whatever is in here. These rules only ever say no. They are kept in
// mail-permission-store.ts and checked in connected-apps.ts. The window uses
// this file too.
export type MailRule = {
  id: string;
  kind: "trusted" | "blocked";
  address: string;
};
export type MailRules = {
  // Whether it can put new emails on a card at all, in any mailbox.
  drafting: boolean;
  // Only trusted addresses can get an email from it, in this mailbox.
  only: boolean;
  rules: MailRule[];
};
// What the window gets. Rules about addresses belong to one bot in one mailbox.
export type MailRulesView = {
  // The bot's name.
  name: string;
  drafting: boolean;
  mailbox: null | {
    id: string;
    // As the person knows it, such as “Gmail · Work”.
    service: string;
    address?: string;
    only: boolean;
    rules: MailRule[];
    // This service doesn't say where an answer goes.
    unseen: boolean;
  };
};
export const noRules: MailRules = { drafting: true, only: false, rules: [] };

// The same address, however it is written. Two addresses that merely reach the
// same person stay different, and the settings say so.
export function canonical(address: string) {
  const text = address.trim().normalize("NFC");
  const at = text.lastIndexOf("@");
  let server = text.slice(at + 1);
  try {
    server = new URL("http://" + server).hostname;
  } catch {}
  return (text.slice(0, at + 1) + server).toLowerCase();
}

// An action that writes or sends an email.
export const isMailAction = ({ draft, folder }: AppAction) =>
  !!draft || !!folder;
// The boxes that say who gets an email. A new box in a mail action has to be one
// of these or listed as content below. A test makes sure of that.
const words = (key: string) =>
  key.replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase();
export const reaches = (action: AppAction, key: string) =>
  /^emails?$/.test(field(action, key).as ?? "") ||
  /(?:^|_)(?:to|b?cc|recipients?|e?mails?|address(?:es)?)(?:_|$)/.test(
    words(key),
  );
// An answer can go to whoever wrote, without a box that says who that is. Boxes
// for copies don't change that.
export const saysWhere = (action: AppAction) =>
  Object.keys(action.fields).some(
    (key) => reaches(action, key) && !/(?:^|_)b?cc(?:_|$)/.test(words(key)),
  );
export const mailContent = new Set([
  "subject",
  "body",
  "message_body",
  "comment",
  "thread_id",
  "message_id",
]);
export type Reach = {
  // Everyone it goes to: To, Cc and Bcc alike.
  all: string[];
  // Someone else could get it too, and nobody can say who.
  unclear?: "hidden" | "unread" | "self";
};
const flat = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap(flat)
    : value == null
      ? []
      : typeof value === "string"
        ? // A name can hold a comma, as in “"Doe, Ana" <ana@example.com>”.
          value
            .replace(/"[^"]*"(?=\s*<)/g, "")
            .split(/[,;\r\n]+/)
            .map((one) => one.trim())
            .filter(Boolean)
        : [JSON.stringify(value)];
export function recipientsOf(
  action: AppAction,
  args: Record<string, unknown>,
  // The mailbox's own address, for an email to themselves.
  own?: string,
): Reach {
  const keys = Object.keys(action.fields).filter((k) => reaches(action, k));
  const reach: Reach = { all: [] };
  if (!saysWhere(action)) reach.unclear = "hidden";
  for (const one of keys.flatMap((k) => flat(args[k]))) {
    const address = isSelf(one) ? own : onlyAddress(one);
    if (address && isAddress(address)) reach.all.push(canonical(address));
    else reach.unclear ??= isSelf(one) ? "self" : "unread";
  }
  reach.all = [...new Set(reach.all)];
  return reach;
}

export const statusOf = (rules: MailRule[], address: string) =>
  rules.find((r) => r.address === canonical(address))?.kind;
// Why an email can't go to these people, or nothing if no rule is against it.
// `person` is for the card. A bot hears what to do instead of trying again.
export function refusal(
  { only, rules }: Pick<MailRules, "only" | "rules">,
  { all, unclear }: Reach,
  person: boolean,
) {
  const blocked = all.filter((a) => statusOf(rules, a) === "blocked");
  const strange = only
    ? all.filter((a) => statusOf(rules, a) !== "trusted")
    : [];
  const strict = only || rules.some((r) => r.kind === "blocked");
  const names = (some: string[]) =>
    some.length > 3
      ? `${some.slice(0, 3).join(", ")} and ${some.length - 3} more`
      : some.join(" and ");
  const are = (some: string[]) => (some.length > 1 ? "are" : "is");
  const why = blocked.length
    ? `${names(blocked)} ${are(blocked)} blocked for ${person ? "this bot" : "you"} in this mailbox`
    : strange.length
      ? `${person ? "This bot" : "You"} can only email trusted people from this mailbox, and ${names(strange)} ${are(strange)}n’t trusted`
      : strict && unclear
        ? unclear === "hidden"
          ? "This service doesn’t say who an answer goes to, so it can’t be checked against the email rules of this mailbox"
          : unclear === "self"
            ? "The address of this mailbox isn’t known yet, so it can’t be checked against the email rules"
            : "Not every address could be read, so it can’t be checked against the email rules of this mailbox"
        : "";
  return (
    why &&
    (person
      ? why + ". Nothing was sent. You can change this under Manage rules."
      : why +
        ". That is the person’s own rule, so nothing was shown or saved. Tell them in one sentence. Don’t try another address, mailbox or tool, and don’t type the email out.")
  );
}
export const draftingOff =
  "The person turned off email drafts for you, so nothing was shown or saved. Tell them in one sentence that they can turn them on again in Settings, under Permissions. Don’t type the email out.";
