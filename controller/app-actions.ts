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
    | "record";
  // Where the value belongs, such as "data.projects.0". The box's own name if left out.
  into?: string;
};
export type Fields = Record<string, string | Field>;
export type AppAction = {
  slug: string;
  title: string;
  write: boolean;
  fields: Fields;
  fixed: Record<string, unknown>;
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
  actions: AppAction[];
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
  // Posse is waiting for the person to finish in the browser.
  signing?: boolean;
};
export type Grant = {
  conversation: string;
  account: string;
  level: Level;
  revision: string;
};
export type AppState = {
  configured: boolean;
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
};
export type Review = {
  id: string;
  service: string;
  title: string;
  fields: [string, string][];
  // Why it asks when this bot normally doesn't have to.
  why?: string;
};

// What the person wrote, and whether this answer has read anything they didn't.
export type Turn = {
  message: string;
  // What they wrote earlier, for an address they already gave.
  earlier: string;
  outside: boolean;
};
const address = /[^\s<>"'(),;:]+@[^\s<>"'(),;:]+\.[^\s<>"'(),;:.]+/g;
const change =
  /\b(?:add|append|answer|apply|archive|assign|book|change|close|comment|complete|copy|create|draft|e-?mail|enter|file|fill|finish|forward|insert|invite|log|make|mark|message|move|note|open|organi[sz]e|post|prepare|publish|put|record|reply|reschedule|respond|save|schedule|send|set|share|submit|subscribe|tell|text|tick|update|upload|write)\b/i;
const outward = /SEND|REPLY|POST_|_POST|PUBLISH|MESSAGE|SUBSCRIBE|LIST_MEMBER/;
const sending =
  /\b(?:answer|comment|e-?mail|forward|message|notify|post|publish|reply|respond|send|share|subscribe|tell|text|write)\b/i;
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
      (key === "recipient_email" || field(action, key).as === "email") &&
      (value.toLowerCase().match(address) ?? [value.toLowerCase()]).some(
        (a) => !given.includes(a),
      ),
  );
}
