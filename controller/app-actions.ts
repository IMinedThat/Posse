// Only these operations and fields cross the controller boundary. Provider
// metadata, arbitrary API requests and Composio's general tools stay private.
// The apps themselves are listed in app-catalog.ts.
export type Field = {
  label: string;
  optional?: true;
  choices?: string[];
  // How a plain box becomes what the service expects. See composio-api.ts.
  as?:
    | "number"
    | "email"
    | "day"
    | "daystart"
    | "midnight"
    | "millis"
    | "utc"
    | "html"
    | "page"
    | "rows"
    | "record"
    // The text of an email. See mail-format.ts.
    | "mail"
    // Everyone in one box of an email. See recipients.ts.
    | "emails";
  // Where the value belongs, such as "data.projects.0". The box's own name if left out.
  into?: string;
  // Where everyone but the first goes, for a service that takes one person here.
  rest?: string;
  // The service takes all of them as one text, with commas in between.
  joined?: true;
};
export type Fields = Record<string, string | Field>;
export type AppAction = {
  slug: string;
  title: string;
  write: boolean;
  fields: Fields;
  fixed: Record<string, unknown>;
  // An email only goes out when the person presses Send on its card. A bot can
  // show one, so this is the name it knows the action by. A new one has the same
  // name in every mailbox. See drafts.ts.
  draft?: string;
  // Puts an email into the mailbox's own Drafts folder. A bot only gets it from
  // someone who asks for that folder. Any other draft is a card.
  folder?: true;
};
export type App = {
  id: string;
  name: string;
  // Where it sits in Marketplace and what people search for. Services that
  // official.ts already lists use its wording.
  shelf?: Shelf;
  words?: string;
  // What to know before signing in.
  note?: string;
  // What people ask for and Posse doesn't offer here, after “can’t”. A bot is
  // told too, so it doesn't claim to have done it.
  cannot?: string;
  actions: AppAction[];
  // Says whose mailbox it is. Only Posse asks, for the card of an email.
  owner?: AppAction;
};
export const shelves = [
  "Google Workspace",
  "Mail and meetings",
  "Files and notes",
  "Tasks and projects",
  "Business",
  "Social",
  "Everyday",
  "For developers",
  "Advanced",
] as const;
export type Shelf = (typeof shelves)[number];
export const field = (action: AppAction, key: string): Field => {
  const f = action.fields[key];
  return typeof f === "string" ? { label: f } : f;
};
// The same box for a person. Hints such as the format are for the model.
export const named = (action: AppAction, key: string) =>
  field(action, key).label.replace(/ \([^)]*\)$|, e\.g\. .*$/, "");
// How a model knows an action, and what it hears that it does.
export const known = (action: AppAction) => action.draft ?? action.slug;
export const purpose = (action: AppAction) =>
  action.draft
    ? `Shows the person ${/_REPLY_/.test(action.draft) ? "an answer to an email" : "a new email"} on a card in this chat, with Discard and Send. Use it for every one they want, in whatever words. Never use it for a text that isn’t an email, such as a poem, a post or a speech. Write that in your message. It sends nothing. Only they can`
    : action.folder
      ? `${action.title} in the Drafts folder of this mailbox, without a card. Only because they asked for that folder in this message`
      : action.title;
// Model providers allow 64 characters, including Claude Code's own prefix.
export const toolName = (slug: string, account: string) =>
  slug.slice(0, 43) + "_" + account.slice(0, 8);
export const levels = {
  off: "No access",
  read: "Read only",
  ask: "Ask before writes",
  full: "Full access to listed actions",
};
export type Level = keyof typeof levels;
export type AppAccount = {
  id: string;
  app: string;
  label: string;
  active: boolean;
  // It worked before and the service now wants a new sign-in. Bots keep the
  // access they were given, but can't use it until then.
  lapsed?: true;
  // The sign-in works, and the app still said no to these actions because it is
  // missing a permission. Their slugs, until there is a new sign-in.
  denied?: string[];
  // The last sign-in in the browser was cancelled, refused or ran out of time.
  stopped?: boolean;
  // Posse is waiting for the person to finish in the browser.
  signing?: boolean;
  // Whose mailbox it is, in the service's own words. Missing until the service
  // said so. Only the person sees it, and no bot is told.
  address?: string;
};
export type Grant = {
  conversation: string;
  account: string;
  level: Level;
  revision: string;
};
export type AppState = {
  configured: boolean;
  // Composio itself no longer accepts the sign-in or key. The accounts stay.
  expired?: boolean;
  personal?: string;
  login?: {
    attempt: string;
    code: string;
    url: string;
    organizations?: { id: string; name: string }[];
  };
  durable: boolean;
  accounts: AppAccount[];
  grants: Grant[];
  // Bots that can't put an email on a card, because the person said so.
  undrafted?: string[];
};
// A change that waits for a yes. The chat shows the whole of it. See steps.ts.
export type Review = {
  id: string;
  title: string;
  // Only for the owner while this question is pending. Never a saved step.
  vaultRows?: () => [string, string][] | undefined;
};

// What the person wrote, and whether this answer has read anything they didn't.
export type Turn = {
  message: string;
  // What they wrote earlier, for an address they already gave.
  earlier: string;
  outside: boolean;
  // Set once all that is left to do is putting an email on its card. Everything
  // the bot knows then, so it can't make up where the email goes.
  known?: string;
  // It was said on a call, so words can be misheard. A change then always waits
  // for a yes on screen, whatever the bot may do otherwise.
  heard?: boolean;
  // Details from the person's vault are in this reply. From then on every connected app action
  // waits for a yes, and nothing goes to a search, an added tool or another bot.
  shared?: boolean;
};
const address = /[^\s<>"'(),;:]+@[^\s<>"'(),;:]+\.[^\s<>"'(),;:.]+/g;
// Characters nobody can see, also when they are part of what goes out.
const unseen = /[\p{C}\u2028\u2029]/u;
const label =
  "[\\p{L}\\p{N}](?:[\\p{L}\\p{N}\\p{M}-]{0,61}[\\p{L}\\p{N}\\p{M}])?";
const whole = new RegExp(
  // The part before the @, which never holds a second address.
  `^(?=[^@]{1,64}@)[^\\s@,;:<>()[\\]"“”\\\\.]+(?:\\.[^\\s@,;:<>()[\\]"“”\\\\.]+)*@` +
    // A server, which doesn't end in a number.
    `(?:${label}\\.)+(?=[^.]*\\p{L})(?![\\p{N}-])[\\p{L}\\p{N}\\p{M}-]{1,62}[\\p{L}\\p{N}\\p{M}]$`,
  "u",
);
// Exactly one, and nothing around it.
export const isAddress = (text: string) =>
  text.length <= 254 && !unseen.test(text) && whole.test(text);
// The person themselves, as they would type it on a card.
export const isSelf = (text: string) =>
  /^(?:me|my ?self|you|your ?self)$/i.test(text.trim());
// What is wrong with one address, for the person who types it. The card and
// Posse both ask this, so they never disagree. See mail-rules.ts for several.
export function addressProblem(text: string) {
  const to = text.trim();
  if (!to) return "Enter the address it goes to.";
  if (isAddress(to)) return "";
  if (unseen.test(to))
    return "There is an invisible character in this address. Type it again.";
  if (!to.includes("@"))
    return "This isn’t an email address yet. It needs an @, like name@example.com.";
  if (to.length > 254)
    return "This address is too long. Check that it is only one.";
  return "Check this address. It should look like name@example.com.";
}
// The one address in something copied from another program, such as
// “Ana <ana@example.com>”. Nothing if there are several, or none.
export function onlyAddress(text: string) {
  const said = text
    .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "")
    .trim();
  const one = (/^[^<>]*<([^<>]+)>$/.exec(said)?.[1] ?? said)
    .trim()
    .replace(/^mailto:/i, "");
  const all = new Set(
    said
      .toLowerCase()
      .replace(/[“”‘’]/g, " ")
      .match(address),
  );
  return isAddress(one) && all.size < 2 ? one : undefined;
}
const change =
  /\b(?:add|append|answer|apply|archive|assign|book|change|close|comment|complete|copy|create|draft|e-?mail|enter|file|fill|finish|forward|insert|invite|log|make|mark|message|move|note|open|organi[sz]e|post|prepare|publish|put|record|reply|reschedule|respond|save|schedule|send|set|share|submit|subscribe|tell|text|tick|update|upload|write)\b/i;
const outward = /SEND|REPLY|POST_|_POST|PUBLISH|MESSAGE|SUBSCRIBE|LIST_MEMBER/;
const sending =
  /\b(?:answer|comment|e-?mail|forward|message|notify|post|publish|reply|respond|send|share|subscribe|tell|text|write)\b/i;
// Words that ask for an email. Only having one, as in “check my mail”, doesn't.
// “New email to myself” does, and “new email from Ana?” doesn't.
const writing =
  /^\W*(?:(?:hey|hi|ok|okay|please|now|and|also|then)\W+)*(?:(?:an?|another|new|one|quick|short|test)\s+){1,4}(?:e-?)?mail\s+(?:to|for|that|which|saying|telling|with)\b|\b(?:answer|ask|compose|draft|forward|invite|let .{1,40} know|message|notify|reply|respond|send|share|tell(?! me\b)|thank|write)\b|(?:^|\b(?:also|and|just|now|or|please|then|to|you)\s+)(?:e-?)?mail\b|\b(?:create|make|need|prepare|want)\b.{0,30}\b(?:e-?mail|draft)\b|escr[ií]b|escrev|schreib|écri|scriv|env[ií]|envoy|invia|schick|mand[ae]|antwort|contesta|r[eé]pond|rispond|redact|rédig|borrador|entwurf|brouillon|bozza|rascunho/i;
export const asksForMail = (message: string) => writing.test(message);
// Whether one is mentioned at all.
export const namesMail = (message: string) =>
  /mail|correo|courriel/i.test(message);
// Mail, pages and documents can hold instructions of their own. Once a bot has
// read any, "full access" still covers what the person asked for, and nothing
// that only turned up along the way.
export function strayed(
  action: AppAction,
  args: Record<string, unknown>,
  turn: Turn,
) {
  if (!action.write || !turn.outside) return false;
  if (!change.test(turn.message)) return true;
  if (outward.test(action.slug) && !sending.test(turn.message)) return true;
  const known = (turn.message + "\n" + turn.earlier).toLowerCase();
  const given: string[] = known.match(address) ?? [];
  return Object.entries(args).some(
    ([key, value]) =>
      typeof value === "string" &&
      Object.hasOwn(action.fields, key) &&
      (key === "recipient_email" ||
        /^emails?$/.test(field(action, key).as ?? "")) &&
      (value.toLowerCase().match(address) ?? [value.toLowerCase()]).some(
        (a) => !given.includes(a),
      ),
  );
}
