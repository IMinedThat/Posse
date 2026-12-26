import { ConnectionError, NotSent } from "./native.ts";
import type { AppAction } from "./app-actions.ts";

// What an answer from Composio, or from the app behind it, says about one use of
// an action. A change that didn't clearly fail may have been made, so everything
// here leans towards “nobody can say”. The published answers are at
// docs.composio.dev/reference/errors and under tool-router there.
export type Trouble =
  // The sign-in doesn't cover this. A new one can.
  | "scope"
  // The account itself may not do this there. A new sign-in changes nothing.
  | "forbidden"
  // The app no longer takes the sign-in.
  | "signin"
  | "limit"
  | "missing"
  | "invalid"
  // The app gave up or took too long, so the change may still have been made.
  | "busy"
  | "unknown";

// Composio answered, and the answer was no.
export class Refusal extends ConnectionError {
  constructor(
    readonly status: number,
    // In someone else's words. Only for telling refusals apart.
    readonly said: string,
    text: string,
  ) {
    super(text);
  }
}

const byStatus = (status: number): Trouble =>
  (
    ({
      400: "invalid",
      401: "signin",
      403: "forbidden",
      404: "missing",
      410: "missing",
      413: "invalid",
      422: "invalid",
      429: "limit",
    }) as Record<number, Trouble>
  )[status] ?? (status === 408 || status >= 500 ? "busy" : "unknown");
// A status only counts where a program wrote it, never as a number in a title.
const written =
  /(?:\bstatus(?:[_ ]?code)?["']?\s*[:=]?\s*|\bHTTP(?:\/\d(?:\.\d)?)?(?: Error)?:?\s+|["']code["']\s*:\s*|^\W*)([1-5]\d\d)\b(?!-)/i;
export function trouble(said: unknown, status?: number): Trouble {
  let text = "";
  try {
    text = (typeof said === "string" ? said : (JSON.stringify(said) ?? ""))
      .slice(0, 20000)
      .trim();
  } catch {}
  const found = Number(written.exec(text)?.[1]) || status || 0;
  // First of all, because it means that nobody knows.
  if (
    found === 408 ||
    found >= 500 ||
    /\btimed?[ -]?out\b|\btimeout\b|deadline.?exceeded|temporarily unavailable|service unavailable|internal (?:server )?error|bad gateway|backend.?error|connection (?:was )?(?:reset|closed|aborted)|ECONNRESET|socket hang up/i.test(
      text,
    )
  )
    return "busy";
  // Google and GitHub also send these with 403.
  if (
    /rate.?limit|too many requests|quota.?(?:exceeded|metric)|resource.?exhausted/i.test(
      text,
    )
  )
    return "limit";
  if (
    /insufficient (?:authentication |oauth )?scopes?|scope.?insufficient|insufficient.?scope|missing.?scope|insufficientPermissions\b|insufficient permission\b|not accessible by (?:integration|personal access token)/i.test(
      text,
    )
  )
    return "scope";
  if (
    /no (?:active )?connected account|connected account (?:not found|(?:is |was )?(?:deleted|expired|inactive))|invalid.?grant|invalid (?:authentication )?credentials|\bunauthenticated\b|bad credentials|auth refresh required|(?:access |refresh )?token (?:has )?(?:been )?(?:expired|revoked)/i.test(
      text,
    )
  )
    return "signin";
  if (found) return byStatus(found);
  if (
    /permission.?denied|does not have permission|insufficientFilePermissions/i.test(
      text,
    )
  )
    return "forbidden";
  return "unknown";
}

// Changes that are one request to the app, going by what Composio publishes about
// them. Others can be several, where an early one may have worked before a later
// one was refused, so for those a no still means that nobody can say.
const single = new Set([
  "GMAIL_CREATE_EMAIL_DRAFT",
  "GMAIL_SEND_EMAIL",
  "GMAIL_REPLY_TO_THREAD",
  "GOOGLECALENDAR_CREATE_EVENT",
  "GOOGLECALENDAR_PATCH_EVENT",
  "GOOGLEDRIVE_CREATE_FOLDER",
  "GOOGLESHEETS_CREATE_GOOGLE_SHEET1",
  "GOOGLESHEETS_SPREADSHEETS_VALUES_APPEND",
  "GOOGLESHEETS_VALUES_UPDATE",
  "GITHUB_CREATE_AN_ISSUE",
  "GITHUB_CREATE_AN_ISSUE_COMMENT",
]);
// The change certainly wasn't made.
export const certainly = ({ slug }: AppAction, kind: Trouble) =>
  single.has(slug) && kind !== "busy" && kind !== "unknown";

// Why one use of an action didn't work, for app and person alike. The app has a
// name once connected-apps.ts says it.
export class Failed extends ConnectionError {
  constructor(
    readonly kind: Trouble,
    // Only for something that was looked up, where the app's words can help.
    readonly detail = "",
  ) {
    super(explain(kind, "The app", false, detail));
  }
}
// The change went out, and nobody can say whether it was made.
export class Unsure extends ConnectionError {
  constructor() {
    super(
      "Could not confirm the change. Check the app first. Do not repeat it automatically.",
    );
  }
}
// The change certainly wasn't made, and this is why.
export class Unchanged extends NotSent {
  constructor(readonly kind: Trouble) {
    super(explain(kind, "The app", true));
  }
}
export function explain(
  kind: Trouble,
  name: string,
  write: boolean,
  detail = "",
) {
  const why = {
    scope: `${name} didn’t allow this, because the sign-in is missing a permission. Choose Sign in again for it in Marketplace and allow everything it asks for.`,
    forbidden: `${name} didn’t allow this. Check there whether this account may do it. An admin can also block it.`,
    signin: `${name} didn’t accept the sign-in. Choose Sign in again for it in Marketplace.`,
    limit: `${name} is getting too many requests right now. Try again later.`,
    missing: `${name} couldn’t find that. Check the ID or name, and whether this account can open it.`,
    invalid: `${name} didn’t accept these details. Check them and try again.`,
    busy: `${name} had a problem or took too long. Try again later.`,
    unknown: `${name} couldn’t do this. Check the details and the connection in Marketplace.`,
  }[kind];
  return (
    (write ? "Nothing was changed. " : "") +
    why +
    (detail ? ` It said: “${detail}”` : "")
  );
}
// A few of the app's own words. Never an address, which can hold a pass.
export function quoted(said: unknown) {
  if (typeof said !== "string") return "";
  const text = said
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    .replace(/\bhttps?:\S+/gi, "…")
    .replace(/\S{60,}/g, "…")
    .replace(/[“”]/g, "'")
    .trim();
  return text.length > 200 ? text.slice(0, 199).trimEnd() + "…" : text;
}
// What the service says became of one use of an action. Nothing if it worked.
export function verdict(action: AppAction, result: any) {
  const kind = result?.result_type;
  if (
    kind === "completed" &&
    !result.error &&
    result.data?.successful !== false &&
    result.data?.successfull !== false
  )
    return undefined;
  // It never ran: a setting of their Composio project stopped it, or asks there
  // first. A blocked one that did run has a log.
  if (kind === "input_required" || (kind === "blocked" && !result.log_id)) {
    const text =
      "A setting in your Composio project stopped this before it ran. Check its session hooks and approvals.";
    return action.write
      ? new NotSent("Nothing was changed. " + text)
      : new ConnectionError(text);
  }
  const said = result?.error || result?.data?.error || result?.data?.message;
  const what = trouble(said);
  if (!action.write) return new Failed(what, quoted(said));
  return certainly(action, what) ? new Unchanged(what) : new Unsure();
}
// The same for a request that Composio itself turned down. It never got to the
// app if the key, the plan or its size was the reason.
export function turnedDown(action: AppAction, error: Refusal) {
  const { status } = error;
  const kind = trouble(error.said);
  const own = [401, 402, 413].includes(status);
  const plain = own || kind === "unknown";
  if (!action.write) return plain ? error : new Failed(kind);
  if (
    own ||
    (single.has(action.slug) &&
      plain &&
      [403, 404, 410, 422, 429].includes(status))
  )
    return new NotSent("Nothing was changed. " + error.message);
  return !plain && certainly(action, kind) ? new Unchanged(kind) : new Unsure();
}

// What a bot reads of an answer. It has to know when that isn't all of it, or it
// takes the first few for everything there is.
const most = 16000;
export function readable(data: unknown) {
  const all = JSON.stringify(data ?? { completed: true });
  const notes = [
    all.length > most &&
      "This answer was too long, so only its start is here. Ask for less to see the rest.",
    further(data, 4) &&
      "There are more results than these, and Posse can’t load the next page. Narrow it down to find others.",
  ].filter(Boolean);
  if (!notes.length) return all;
  const note = `\n[Posse: ${notes.join(" ")} Don’t say this is everything.]`;
  return all.slice(0, most - note.length) + note;
}
function further(value: any, deep: number): boolean {
  if (!value || typeof value !== "object" || !deep) return false;
  for (const name of ["nextPageToken", "next_page_token"])
    if (typeof value[name] === "string" && value[name]) return true;
  return Object.values(value)
    .slice(0, 50)
    .some((inside) => further(inside, deep - 1));
}
