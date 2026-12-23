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
};
