import { type AppAction, type Level } from "./app-actions.ts";

// When a bot has to ask. The window shows this and the controller decides by it,
// right before anything happens. No rule here gives access: that is still the
// level of an account, and an email still waits for Send.
export const modes = {
  usual: "Follow each app’s access",
  changes: "Review app changes",
  everything: "Review app reads and changes",
} as const;
export type Mode = keyof typeof modes;
export type Effect = "ask" | "never" | "block";
export type Rule = {
  id: string;
  // None for something on this computer.
  account: string | null;
  // The slug of an action, “*” for a whole account, or a part of this computer.
  subject: string;
  effect: Effect;
  box: string | null;
  value: string | null;
  expires: string | null;
};
export type Policy = { mode: Mode; rules: Rule[] };
export type Result =
  "allowed" | "unasked" | "declined" | "late" | "over" | "blocked" | "setting";
export type Entry = {
  id: string;
  at: string;
  result: Result;
  service: string;
  title: string;
};
export type PolicyView = Policy & { log: Entry[]; more: boolean };
export const usual: Policy = { mode: "usual", rules: [] };

// What a bot can reach without a connected app. Each says which choices Posse can
// really hold it to.
export const parts = {
  files: {
    name: "Files you attach",
    choices: { usual: "Can read them", block: "Off" },
    about:
      "Off hides earlier attachments from new replies and stops new uploads. This never grants folder access.",
  },
  web: {
    name: "Web",
    choices: { usual: "Can search and open", block: "Off" },
    about:
      "ChatGPT or Claude handles searches and sites you name. Posse can’t ask before each search.",
  },
  library: {
    name: "Tools from Marketplace",
    choices: { usual: "Can read", ask: "Ask each time", block: "Off" },
    about:
      "Tools you added directly only read. If a chat can’t show a question, tools that need approval stay off.",
  },
  vault: {
    name: "Vault",
    choices: { usual: "Asks each time", block: "Off" },
    about:
      "Only entries you gave this bot access to, while the vault is unlocked. Off counts at once and keeps that access for later.",
  },
  desktop: {
    name: "Linux desktop",
    choices: { usual: "Asks for each request", block: "Off" },
    about:
      "Only for bots with a desktop. Your approval counts once. Passwords and buttons such as Send or Buy stay with you.",
  },
} as const satisfies Record<
  string,
  {
    name: string;
    choices: { usual: string; ask?: string; block: string };
    about: string;
  }
>;
export type PartName = keyof typeof parts;
export const isPart = (name: unknown): name is PartName =>
  typeof name === "string" && Object.hasOwn(parts, name);
export function partRule({ mode, rules }: Policy, name: PartName) {
  const own = rules.find((r) => !r.account && r.subject === name)?.effect;
  if (own === "block") return "block";
  return own === "ask" || (name === "library" && mode === "everything")
    ? "ask"
    : "usual";
}

// Only additive operations with a single, explicit destination. New catalog
// entries and all outbound messages are ineligible by default.
const destinations = new Map([
  ["GOOGLETASKS_INSERT_TASK", "tasklist_id"],
  ["TODOIST_CREATE_TASK", "project_id"],
  ["CLICKUP_CREATE_TASK", "list_id"],
  ["MICROSOFT_TODO_CREATE_TASK", "list_id"],
  ["TICKTICK_CREATE_TASK", "projectId"],
  ["BOX_CREATE_FOLDER", "parent__id"],
  ["ONE_DRIVE_ONEDRIVE_CREATE_FOLDER", "parent_folder"],
]);
export function destination(action: AppAction) {
  const key = destinations.get(action.slug);
  return action.write &&
    !action.draft &&
    key &&
    Object.hasOwn(action.fields, key)
    ? key
    : undefined;
}
export function neverProblem(action: AppAction, box?: string | null) {
  if (!destination(action) || box !== destination(action))
    return "Choose an eligible action and one exact destination.";
  return "";
}

export type Judged = { says: "allow" | "ask" | "block"; why?: string };
// The strictest rule wins. “Never ask” only takes away the question that the
// access of an app comes with.
export function judge(
  policy: Policy,
  {
    account,
    action,
    args,
    level,
    strayed,
    shared,
  }: {
    account: string;
    action: AppAction;
    args: Record<string, unknown>;
    level: Level;
    // The idea may come from something the bot read.
    strayed?: boolean;
    shared?: boolean;
  },
): Judged {
  if (level === "off" || (level === "read" && action.write))
    return { says: "block", why: "This bot doesn’t have access to do this." };
  const own = policy.rules.filter((r) => r.account === account);
  const has = (effect: Effect, subject: string) =>
    own.some((r) => r.effect === effect && r.subject === subject);
  if (has("block", action.slug))
    return {
      says: "block",
      why: `“${action.title}” is blocked for this bot in Settings, under Permissions.`,
    };
  if (shared)
    return {
      says: "ask",
      why: "Details from your vault were shared in this reply. Check that they only go where you want them.",
    };
  if (policy.mode === "everything")
    return { says: "ask", why: "You chose to review app reads and changes." };
  if (has("ask", action.slug) || has("ask", "*"))
    return { says: "ask", why: "You have a rule to be asked about this." };
  if (!action.write) return { says: "allow" };
  if (policy.mode === "changes")
    return {
      says: "ask",
      why: level === "full" ? "You chose to review every change." : undefined,
    };
  const never = own.some(
    (r) =>
      r.effect === "never" &&
      r.subject === action.slug &&
      !neverProblem(action, r.box) &&
      !!r.box &&
      !!r.value &&
      args[r.box] === r.value &&
      !!r.expires &&
      Date.parse(r.expires) > Date.now(),
  );
  if (level !== "full" && !never) return { says: "ask" };
  return strayed
    ? {
        says: "ask",
        why: `${level === "full" ? "This bot has full access" : "You chose not to be asked about this"}. It asks this time because the idea may come from something it read, not from you.`,
      }
    : { says: "allow" };
}
