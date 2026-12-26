import { randomUUID } from "node:crypto";
import { ConnectionError, NotApproved, Unreachable } from "./native.ts";
import {
  Refusal,
  readable,
  turnedDown,
  Unsure,
  verdict,
} from "./app-results.ts";
import { pinned } from "./remote.ts";
import {
  field,
  isAddress,
  known,
  purpose,
  type AppAction,
  type AppAccount,
  type Field,
  type Review,
  type Level,
} from "./app-actions.ts";

import type { Credential, Personal } from "./composio-login.ts";
import { outgoing } from "./mail-format.ts";
import { asLine, mostPeople, people } from "./recipients.ts";

type Remote = { user: string; remote: string };
export type Linked = AppAccount &
  Remote & {
    // While someone signs in again, the new connection waits here.
    next?: Remote;
  };
const session = "/tool_router/session";
const checkId = (s: unknown): string => {
  if (typeof s !== "string" || !/^[-\w]{1,200}$/.test(s))
    throw new ConnectionError("Composio returned an invalid identifier.");
  return s;
};
export async function transport(
  headers: Record<string, string>,
  path: string,
  body?: object,
  signal?: AbortSignal,
) {
  const deadline = AbortSignal.timeout(30000);
  try {
    return await exchange(
      headers,
      path,
      signal ? AbortSignal.any([signal, deadline]) : deadline,
      body,
    );
  } catch (error) {
    if (error instanceof ConnectionError || signal?.aborted) throw error;
    throw new Unreachable(
      deadline.aborted
        ? "Composio took too long to answer. Try again."
        : "Couldn’t reach Composio. Check your internet connection and try again.",
    );
  }
}
const wait = (seconds: number) => {
  const minutes = Math.ceil(seconds / 60);
  const [n, unit] =
    minutes < 60 ? [minutes, "minute"] : [Math.ceil(minutes / 60), "hour"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
};
// Why Composio said no, in its own words. They never leave app-results.ts.
async function reason(response: import("node:http").IncomingMessage) {
  let raw = "";
  try {
    response.setEncoding("utf8");
    for await (const part of response) {
      raw += part;
      if (raw.length > 20000) break;
    }
    const { error } = JSON.parse(raw);
    return typeof error === "string"
      ? error
      : [error?.slug, error?.message].filter(Boolean).join(" ").slice(0, 2000);
  } catch {
    return "";
  } finally {
    response.destroy();
  }
}
async function exchange(
  headers: Record<string, string>,
  path: string,
  signal: AbortSignal,
  body?: object,
) {
  const send = await pinned(new URL("https://backend.composio.dev"));
  const response = await send(
    "/api/v3.1" + path,
    signal,
    {
      ...headers,
      accept: "application/json",
      "content-type": "application/json",
    },
    body && JSON.stringify(body),
  );
  const status = response.statusCode!;
  if (status >= 500) {
    response.destroy();
    throw new Unreachable("Composio is having trouble. Try again in a moment.");
  }
  if (status < 200 || status >= 300) {
    const said = await reason(response);
    const pause = Number(response.headers["retry-after"]);
    throw new Refusal(
      status,
      said,
      status === 401
        ? "Composio no longer accepts this sign-in. Open Marketplace and sign in to Composio again. Your accounts stay."
        : status === 403
          ? "Check project permissions and the connected app’s access."
          : status === 429
            ? `Composio reached a limit. Try again ${pause > 0 && pause <= 86400 ? "in about " + wait(pause) : "later"}.`
            : status === 402
              ? "Composio needs a different plan. No upgrade was requested."
              : "Composio refused this request. Check the connection and app permissions.",
    );
  }
  let raw = "";
  response.setEncoding("utf8");
  for await (const part of response) {
    raw += part;
    if (raw.length > 2000000)
      throw new ConnectionError(
        "The response was too large. Try a smaller request.",
      );
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new ConnectionError("Invalid Composio response.");
  }
}
export function authHeaders(key: Credential): Record<string, string> {
  return typeof key === "string"
    ? { "x-api-key": key }
    : {
        "x-user-api-key": key.token,
        "x-org-id": key.org,
        "x-project-id": key.project,
      };
}
// Keys and sign-ins that Composio turned away, until one works again.
const rejected = new Set<string>();
const secret = (key: Credential) => (typeof key === "string" ? key : key.token);
export const turnedAway = (key: Credential) => rejected.has(secret(key));
export async function request(
  key: Credential,
  path: string,
  body?: object,
  signal?: AbortSignal,
) {
  const data = await transport(authHeaders(key), path, body, signal).catch(
    (error) => {
      if (error instanceof Refusal && error.status === 401)
        rejected.add(secret(key));
      throw error;
    },
  );
  rejected.delete(secret(key));
  // Session MCP configurations can contain the user's key. Never forward them.
  if (path === session) {
    if (typeof key !== "string" && data.config?.user_id !== key.user)
      throw new ConnectionError("Composio could not confirm the For You user.");
    return { session_id: checkId(data.session_id) };
  }
  if (JSON.stringify(data).includes(typeof key === "string" ? key : key.token))
    throw new ConnectionError(
      "Composio returned a credential. Revoke the key.",
    );
  return data;
}
const limited = {
  instant: false,
  workbench: { enable: false },
  proxy_execute: { enable: false },
};
export async function validateKey(key: string) {
  if (typeof key !== "string" || !/^ak_[\w.-]{10,500}$/.test(key))
    throw new ConnectionError("Use a Platform project key starting with ak_.");
  checkId(
    (
      await request(key, session, {
        ...limited,
        user_id: randomUUID(),
        toolkits: { enable: [] },
      })
    ).session_id,
  );
}
export async function link(key: Credential, app: string, label: string) {
  const user = typeof key === "string" ? randomUUID() : key.user;
  const id = checkId(
    (
      await request(key, session, {
        ...limited,
        user_id: user,
        toolkits: { enable: [app] },
      })
    ).session_id,
  );
  const result = await request(key, session + "/" + id + "/link", {
    toolkit: app,
  });
  const url = new URL(result.redirect_url);
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    ![
      "connect.composio.dev",
      "app.composio.dev",
      "backend.composio.dev",
    ].includes(url.hostname)
  )
    throw new ConnectionError("Unexpected Composio sign-in address.");
  return {
    url: url.href,
    account: {
      id: randomUUID(),
      app,
      label,
      user,
      remote: checkId(result.connected_account_id),
      active: false,
    },
  };
}
export async function personalAccounts(
  key: Personal,
  app: string,
  call = request,
) {
  const result: { remote: string; label: string }[] = [];
  const params = new URLSearchParams({
    user_ids: key.user,
    toolkit_slugs: app,
    account_type: "PRIVATE",
    statuses: "ACTIVE",
    limit: "100",
  });
  for (let page = 0; page < 10; page++) {
    const data = await call(key, "/connected_accounts?" + params);
    for (const item of data.items) {
      if (
        item.toolkit?.slug !== app ||
        item.status !== "ACTIVE" ||
        item.is_disabled ||
        item.auth_config?.is_disabled ||
        item.experimental?.account_type === "SHARED" ||
        (item.user_id !== undefined && item.user_id !== key.user)
      )
        continue;
      const remote = checkId(item.id);
      const name = [item.alias, item.word_id].find(
        (v) => typeof v === "string" && /^[\p{L}\p{N} ._-]{1,32}$/u.test(v),
      );
      result.push({ remote, label: name?.trim() || remote.slice(-12) });
    }
    if (!data.next_cursor) return result;
    params.set("cursor", data.next_cursor);
  }
  throw new ConnectionError("Too many accounts. Use a dedicated project key.");
}
// Every service has its own word for the address of an account, and some wrap
// their answer.
export function ownAddress(answer: string) {
  const look = (value: any, deep: number): string | undefined => {
    if (!value || typeof value !== "object" || !deep) return undefined;
    for (const name of ["emailAddress", "mail", "userPrincipalName"])
      // Guests of a company have a sign-in name that isn't an address.
      if (typeof value[name] === "string" && !value[name].includes("#EXT#"))
        if (isAddress(value[name])) return value[name];
    for (const inside of Object.values(value)) {
      const found = look(inside, deep - 1);
      if (found) return found;
    }
  };
  try {
    return look(JSON.parse(answer), 4);
  } catch {
    return undefined;
  }
}
// Where a sign-in stands: it can be used, nobody finished it yet, or it is over.
export type Standing = "active" | "waiting" | "ended";
export async function standing(
  key: Credential,
  a: Linked,
  call = request,
): Promise<Standing> {
  if (typeof key !== "string") {
    if (a.user !== key.user) return "ended";
    const mine = await personalAccounts(key, a.app, call);
    if (mine.some((item) => item.remote === a.remote)) return "active";
  }
  let data;
  try {
    data = await call(key, "/connected_accounts/" + checkId(a.remote));
  } catch (error) {
    // Someone removed it in Composio.
    if (error instanceof Refusal && [404, 410].includes(error.status))
      return "ended";
    throw error;
  }
  if (["FAILED", "EXPIRED", "INACTIVE", "REVOKED"].includes(data?.status))
    return "ended";
  return typeof key === "string" &&
    data?.id === a.remote &&
    data.toolkit?.slug === a.app &&
    (!data.user_id || data.user_id === a.user) &&
    data.status === "ACTIVE" &&
    !data.auth_config?.is_disabled &&
    data.experimental?.account_type !== "SHARED" &&
    !data.is_disabled
    ? "active"
    : "waiting";
}
const badText =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/;
const markup = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .trim()
    .split(/\r?\n/)
    .map((line) => "<p>" + line + "</p>")
    .join("");
const dated = (text: string) => {
  const at = new Date(text + "T00:00:00Z");
  if (
    !/^\d{4}-\d\d-\d\d$/.test(text) ||
    Number.isNaN(+at) ||
    at.toISOString().slice(0, 10) !== text
  )
    throw new ConnectionError("Write days like 2027-01-31.");
  return text;
};
// Turn one plain box into what the service expects.
const convert: Record<
  Exclude<NonNullable<Field["as"]>, "mail" | "emails">,
  (text: string) => unknown
> = {
  number(text) {
    const value = Number(text);
    if (!/^-?\d+(\.\d+)?$/.test(text) || Math.abs(value) > 9007199254740991)
      throw new ConnectionError("Use a plain number for numbers and IDs.");
    return value;
  },
  email(text) {
    if (!isAddress(text)) throw new ConnectionError("Use one email address.");
    return text;
  },
  day: dated,
  daystart: (text) => dated(text) + "T00:00:00Z",
  midnight: (text) => dated(text) + "T00:00:00",
  millis: (text) => Date.parse(dated(text)),
  utc(text) {
    if (!/T.*(?:Z|[+-]\d\d:\d\d)$/.test(text) || Number.isNaN(Date.parse(text)))
      throw new ConnectionError(
        "Write times with a UTC offset, like 2027-01-31T15:00:00+01:00.",
      );
    return new Date(text).toISOString().slice(0, 19) + "Z";
  },
  html: markup,
  rows(text) {
    const rows = text.split(/\r?\n/).map((r) => r.split("\t"));
    if (rows.some((r) => r.length !== rows[0].length))
      throw new ConnectionError("Use equally sized rows.");
    return rows;
  },
  page(text) {
    const [title, ...rest] = text.trim().split(/\r?\n/);
    return `<!DOCTYPE html><html><head>${markup(title).replace("<p>", "<title>").replace("</p>", "</title>")}</head><body>${markup(rest.join("\n") || title)}</body></html>`;
  },
  record(text) {
    const pairs = text
      .trim()
      .split(/\r?\n/)
      .map((line) => /^([^:]+):\s*(.*)$/.exec(line));
    if (pairs.some((p) => !p || !p[1].trim()))
      throw new ConnectionError("Write each line as “Field: value”.");
    return Object.fromEntries(pairs.map((p) => [p![1].trim(), p![2].trim()]));
  },
};
// Paths come only from app-catalog.ts, never from a model.
function place(target: any, path: string, value: unknown) {
  const steps = path.split(".");
  const last = steps.pop()!;
  for (const [i, step] of steps.entries())
    target = target[step] ??= /^\d+$/.test(steps[i + 1] ?? last) ? [] : {};
  target[last] = value;
}
function cells(text: string, range: string, formulas: boolean) {
  const rows = text.split(/\r?\n/).map((r) => r.split("\t"));
  if (rows.some((r) => r.length !== rows[0].length))
    throw new ConnectionError("Use equally sized rows.");
  // Excel has no literal mode, so it would run these.
  if (!formulas && rows.flat().some((v) => /^[=+-]/.test(v) && isNaN(+v)))
    throw new ConnectionError("Formulas can’t be written to Excel here.");
  const [from, to = from] = range.replaceAll("$", "").toUpperCase().split(":");
  const cell = (s: string) => {
    const [, letters, n] = /^([A-Z]+)([0-9]+)$/.exec(s)!;
    return {
      row: Number(n),
      column: [...letters].reduce((v, c) => 26 * v + c.charCodeAt(0) - 64, 0),
    };
  };
  const first = cell(from),
    last = cell(to);
  if (
    first.row < 1 ||
    last.row - first.row + 1 !== rows.length ||
    last.column - first.column + 1 !== rows[0].length
  )
    throw new ConnectionError("The values must fit the exact range shown.");
  return rows;
}
// An empty optional box is left out. Anything unexpected is refused.
export function given(action: AppAction, args: Record<string, unknown>) {
  const values: Record<string, string> = {};
  const wrong = () => {
    const names = (optional: boolean) =>
      Object.keys(action.fields)
        .filter((k) => !!field(action, k).optional === optional)
        .join(", ");
    return new ConnectionError(
      "Check the fields for this action. Needed: " +
        (names(false) || "none") +
        (names(true) && ". Optional: " + names(true)) +
        ".",
    );
  };
  if (
    !args ||
    typeof args !== "object" ||
    Array.isArray(args) ||
    Object.keys(args).some((k) => !Object.hasOwn(action.fields, k))
  )
    throw wrong();
  for (const key of Object.keys(action.fields)) {
    const { optional, choices, as } = field(action, key);
    let value = Object.hasOwn(args, key) ? args[key] : undefined;
    if (as === "number" && typeof value === "number") value = String(value);
    if (optional && (value == null || value === "")) continue;
    if (
      typeof value !== "string" ||
      !value.trim() ||
      value.length > 16000 ||
      badText.test(value) ||
      (choices && !choices.includes(value))
    )
      throw wrong();
    values[key] = value;
  }
  return values;
}
export function inputs(action: AppAction, args: Record<string, unknown>) {
  const values = given(action, args);
  const mail =
    values.recipient_email !== undefined ||
    Object.keys(values).some((k) =>
      /^emails?$/.test(field(action, k).as ?? ""),
    );
  if (
    values.recipient_email &&
    field(action, "recipient_email").as !== "emails"
  )
    convert.email(values.recipient_email);
  if (mail && /[\r\n]/.test(values.subject ?? ""))
    throw new ConnectionError("Use a single-line subject.");
  const params: Record<string, unknown> = structuredClone(action.fixed);
  const everyone = new Set<string>();
  for (const [key, value] of Object.entries(values)) {
    const { as, into, rest, joined } = field(action, key);
    if (as === "mail") {
      // Just as its card shows it, with formatting or as plain text.
      const { content, is_html } = outgoing(value);
      place(params, into ?? key, content);
      params.is_html = is_html;
    } else if (as === "emails") {
      const all = people(value);
      // Nobody is left out, and nobody is in there who isn't an address.
      for (const one of all) {
        if (!isAddress(one))
          throw new ConnectionError(
            "Use whole email addresses, separated by commas.",
          );
        if (everyone.has(one.toLowerCase()))
          throw new ConnectionError(
            "Put each person on an email once, in To, Cc or Bcc.",
          );
        everyone.add(one.toLowerCase());
      }
      if (!all.length || everyone.size > mostPeople)
        throw new ConnectionError(
          `Send an email to 1 to ${mostPeople} people at once.`,
        );
      const [first, ...others] = all;
      if (rest) {
        place(params, into ?? key, first);
        if (others.length) place(params, rest, others);
      } else place(params, into ?? key, joined ? asLine(all) : all);
    } else place(params, into ?? key, as ? convert[as](value.trim()) : value);
  }
  // An event that only has a start, such as a Zoom meeting, has no order.
  const start =
      values.start_datetime ??
      values.time_min ??
      (values.end_time && values.start_time),
    end = values.end_datetime ?? values.time_max ?? values.end_time;
  if (
    start &&
    (![start, end].every((t) => /T.*(?:Z|[+-]\d\d:\d\d)$/.test(t)) ||
      !(Date.parse(start) < Date.parse(end)))
  )
    throw new ConnectionError(
      "Use start and end times with UTC offsets, in chronological order.",
    );
  if (values.values) {
    const sheet = values.address === undefined;
    const range = sheet ? values.range : "Sheet!" + values.address;
    if (!/^.+!\$?[A-Z]+\$?\d+(?::\$?[A-Z]+\$?\d+)?$/i.test(range))
      throw new ConnectionError("Specify the sheet and an A1 range.");
    params.values = cells(values.values, range.split("!").pop()!, sheet);
  }
  return params;
}
const hints: Partial<Record<NonNullable<Field["as"]>, string>> = {
  number: "digits only",
  day: "YYYY-MM-DD",
  daystart: "YYYY-MM-DD",
  midnight: "YYYY-MM-DD",
  millis: "YYYY-MM-DD",
  utc: "like 2027-01-31T15:00:00+01:00",
};
export function parameters(action: AppAction) {
  const keys = Object.keys(action.fields);
  return {
    type: "object",
    additionalProperties: false,
    required: keys.filter((k) => !field(action, k).optional),
    properties: Object.fromEntries(
      keys.map((k) => {
        const { label, as, choices } = field(action, k);
        const hint = as && hints[as];
        return [
          k,
          {
            type: "string",
            description: label + (hint ? " (" + hint + ")" : ""),
            ...(choices && { enum: choices }),
          },
        ];
      }),
    ),
  };
}
// A bot with many apps would otherwise carry hundreds of tools. One tool per
// account, with the same actions, fields and checks, keeps that list short.
export function combined(actions: AppAction[]) {
  const about: Record<string, string[]> = {};
  for (const action of actions)
    for (const [k, p] of Object.entries(parameters(action).properties))
      (about[k] ??= []).push(
        p.description + (p.enum ? " [" + p.enum.join(", ") + "]" : ""),
      );
  return {
    description: actions
      .map((action) => {
        const fields = Object.keys(action.fields).map((k) =>
          field(action, k).optional ? k + "?" : k,
        );
        return `${known(action)}: ${purpose(action)}${action.write && !action.draft ? " (changes the account)" : ""}. Fields: ${fields.join(", ") || "none"}.`;
      })
      .join("\n"),
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["action"],
      properties: {
        action: { type: "string", enum: actions.map(known) },
        ...Object.fromEntries(
          Object.entries(about).map(([k, labels]) => [
            k,
            { type: "string", description: [...new Set(labels)].join(" / ") },
          ]),
        ),
      },
    },
  };
}
// How long a change waits for an answer. A whole reply gets five minutes.
const patience = 180000;
const unanswered = {
  declined: "Not approved. Do not retry this action.",
  late: "Not approved: nobody answered in time, so nothing was changed. Do not retry it now. Say they can ask again.",
  over: "Not approved: the reply ended before anyone answered, so nothing was changed.",
};
type Answer = "yes" | keyof typeof unanswered;
export class Approvals {
  pending = new Map<
    string,
    { bot: string; review: Review; finish: (answer: Answer) => void }
  >();
  // How the last questions ended, for an answer that comes twice or too late.
  private closed = new Map<string, { bot: string; answer: Answer }>();
  constructor(private time = patience) {}
  // Which bots are waiting, so their rows can say so from any chat.
  waiting() {
    return Object.fromEntries(
      [...this.pending.values()].map((p) => [p.bot, p.review.title]),
    );
  }
  decide(bot: string, id: string, allow: boolean) {
    const p = this.pending.get(id);
    if (p?.bot === bot) return p.finish(allow === true ? "yes" : "declined");
    const before = this.closed.get(id);
    const answer = before?.bot === bot ? before.answer : undefined;
    throw new ConnectionError(
      answer === "yes"
        ? "You already said yes to this. A second answer changes nothing."
        : answer === "declined"
          ? "This was already discarded, so nothing was changed."
          : "This question was already closed. Your answer came too late and changed nothing.",
    );
  }
  wait(bot: string, review: Review, signal: AbortSignal) {
    signal.throwIfAborted();
    return new Promise<void>((resolve, reject) => {
      const cancel = () => finish("over");
      const timer = setTimeout(() => finish("late"), this.time);
      const finish = (answer: Answer) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", cancel);
        this.pending.delete(review.id);
        this.closed.set(review.id, { bot, answer });
        for (const id of [...this.closed.keys()].slice(0, -50))
          this.closed.delete(id);
        if (answer === "yes") resolve();
        else reject(new NotApproved(answer, unanswered[answer]));
      };
      this.pending.set(review.id, { bot, review, finish });
      signal.addEventListener("abort", cancel, { once: true });
    });
  }
}
export async function execute(
  key: Credential,
  a: Linked,
  action: AppAction,
  args: Record<string, unknown>,
  level: Level,
  check: () => Promise<void>,
  approve: () => Promise<void>,
  signal: AbortSignal,
  call = request,
  // The last moment to keep a change from going out.
  sent = async () => {},
  review = action.write && level === "ask",
) {
  if (level !== "full" && level !== "ask" && (level !== "read" || action.write))
    throw new ConnectionError("This action is disabled.");
  if (typeof key !== "string" && a.user !== key.user)
    throw new ConnectionError("Wrong personal account.");
  if (!action.slug.startsWith(a.app.toUpperCase() + "_"))
    throw new ConnectionError("Wrong account for this action.");
  const params = inputs(action, args);
  await check();
  if (review) await approve();
  signal.throwIfAborted();
  const id = checkId(
    (
      await call(
        key,
        session,
        {
          ...limited,
          user_id: a.user,
          toolkits: { enable: [a.app] },
          tools: { [a.app]: { enable: [action.slug] } },
          connected_accounts: { [a.app]: [a.remote] },
          multi_account: { enable: true, require_explicit_selection: true },
          manage_connections: { enable: false },
        },
        signal,
      )
    ).session_id,
  );
  await check();
  signal.throwIfAborted();
  if (action.write) await sent();
  let result;
  try {
    result = await call(
      key,
      session + "/" + id + "/execute",
      { tool_slug: action.slug, account: a.remote, arguments: params },
      // Hanging up doesn't take back a change that is on its way. It would
      // only hide what became of it.
      action.write ? undefined : signal,
    );
  } catch (error) {
    if (error instanceof Refusal) throw turnedDown(action, error);
    if (action.write) throw new Unsure();
    throw error;
  }
  const problem = verdict(action, result);
  if (problem) throw problem;
  return readable(result.data);
}
