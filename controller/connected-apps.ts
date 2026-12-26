import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { pool } from "./database.ts";
import { root } from "./workspace.ts";
import { sealed } from "./sealed.ts";
import { usable } from "./keychain.ts";
import { ConnectionError, NotSent, Unreachable } from "./native.ts";
import { explain, Failed, Unchanged } from "./app-results.ts";
import { unsettled } from "./app-doubts.ts";
import { openPage } from "./pages.ts";
import type { Going, Tool } from "./inference.ts";
import { apps } from "./app-catalog.ts";
import { asksForFolder } from "./asking.ts";
import {
  addressed,
  boxes,
  edited,
  email,
  final,
  fitted,
  handle,
  keeping,
  lacks,
  older,
  once as onceEach,
  outdated,
  recipient,
  reviewed,
  told,
  unfinished,
  unheaded,
  type Draft,
} from "./drafts.ts";
import * as drafts from "./draft-store.ts";
import { origin } from "./mail-request.ts";
import * as mailRules from "./mail-permission-store.ts";
import * as permissions from "./permission-store.ts";
import { approvals } from "./permission-store.ts";
import { judge } from "./permission-rules.ts";
import {
  draftingOff,
  isMailAction,
  recipientsOf,
  refusal,
  saysWhere,
  type MailRulesView,
} from "./mail-permissions.ts";
import { sentEmail } from "./outcome-store.ts";
import { literal, looks } from "./mail-format.ts";
import { asLine, envelope, goes, people, sameEnvelope } from "./recipients.ts";
import { suggestion, type Step } from "./steps.ts";
import {
  field,
  known,
  named,
  levels,
  purpose,
  strayed,
  toolName,
  type App,
  type Turn,
  type AppState,
  type Grant,
  type AppAction,
} from "./app-actions.ts";
import {
  execute,
  given,
  inputs,
  combined,
  parameters,
  link,
  ownAddress,
  request,
  standing,
  turnedAway,
  validateKey,
  transport,
  personalAccounts,
  type Linked,
} from "./composio-api.ts";

import { PersonalLogin, type Credential } from "./composio-login.ts";
const login = new PersonalLogin(transport);
type Store = { key: Credential; accounts: Linked[] };
const vault = sealed<Store>(root + "/connected-apps.enc", "connected-apps");
let store: Store = { key: "", accounts: [] };
let locked = false;
export const waitingForYou = () => approvals.waiting();
export async function loadApps() {
  try {
    store = (await vault.load()) ?? store;
  } catch {
    locked = true;
  }
  // An email may have been written while they couldn't be opened.
  void reseat("");
}
function requireThat(
  condition: unknown,
  reason = "App access changed. Reopen Marketplace.",
): asserts condition {
  if (!condition) throw new ConnectionError(reason);
}
async function save(next: Store) {
  try {
    await vault.save(next);
  } catch {
    throw new ConnectionError(
      "Could not update the encrypted app store. Check your keychain.",
    );
  }
  store = next;
}
async function state(): Promise<AppState> {
  return {
    configured: !!store.key,
    expired: !!store.key && turnedAway(store.key),
    personal:
      typeof store.key === "string" ? undefined : store.key.name || "For You",
    login: login.view(),
    durable: usable(),
    accounts: store.accounts.map(
      ({ id, label, active, app, lapsed, address, denied }) => ({
        id,
        label,
        active,
        app,
        lapsed,
        denied: denied?.length ? denied : undefined,
        stopped: stopped.has(id) || undefined,
        signing: watching.has(id),
        // Only what is known already. Opening Marketplace asks nobody.
        address,
      }),
    ),
    grants: (
      await pool.query(
        "SELECT * FROM app_grants WHERE account=ANY($1::uuid[])",
        [store.accounts.map((a) => a.id)],
      )
    ).rows,
    undrafted: await mailRules.silent(),
  };
}
// Everything that comes up on the card of an email.
const emails = [email, ...apps.flatMap((app) => app.actions)].filter(
  (t) => t.draft,
);
const appOf = (account: Linked) => apps.find((t) => t.id === account.app)!;
const service = (a: Linked) => appOf(a).name + " · " + a.label;
// Which account it is only matters to a person who has more than one.
const shown = (a: Linked) =>
  store.accounts.some((other) => other.id !== a.id && other.app === a.app)
    ? service(a)
    : appOf(a).name;
// What one use of an action does, for the chat.
const about = (action: AppAction, args: Record<string, unknown>) => ({
  title: action.title,
  write: action.write,
  asked: Object.keys(action.fields)
    .filter((k) => args[k] != null && args[k] !== "")
    .map((k): [string, string] => [named(action, k), String(args[k])]),
});
// The person is told what to do, and a bot what they can do.
const again = (a: Linked, person = false) =>
  person
    ? `${shown(a)} needs a new sign-in. Choose Sign in again for it in Marketplace.`
    : `${service(a)} needs a new sign-in. The person can choose Sign in again for it in Marketplace.`;

// Changes to the list of accounts happen one after another, in the order they
// were asked for. Each one starts from what the last one saved.
let last: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>) {
  const next = last.then(work);
  last = next.catch(() => {});
  return next;
}
const find = (id: string) => store.accounts.find((item) => item.id === id);
const replace = (a: Linked, next: Linked) =>
  save({
    ...store,
    accounts: store.accounts.map((item) => (item.id === a.id ? next : item)),
  });
// A name nobody has to think of, for the first account of an app.
function unused(app: string, label: string) {
  const taken = (name: string) =>
    store.accounts.some(
      (a) => a.app === app && a.label.toLowerCase() === name.toLowerCase(),
    );
  let name = label;
  for (let i = 2; taken(name); i++) name = label.slice(0, 26) + " " + i;
  return name;
}
// Sign-ins that ended in the browser without an account.
const stopped = new Set<string>();
// Asks Composio where one account stands. True once it can be used. A new
// sign-in only takes the place of the old one when it is finished, so one that
// still works keeps working until then.
async function settle(a: Linked): Promise<boolean> {
  const { next, lapsed, denied, ...known } = a;
  if (next) {
    // It could be another mailbox this time.
    const now = { ...known, ...next, address: undefined };
    const how = await standing(store.key, now);
    if (how === "active") {
      // Anything a bot had started with the old sign-in ends here.
      await pool.query(
        "UPDATE app_grants SET revision=gen_random_uuid() WHERE account=$1",
        [a.id],
      );
      // It could be someone else's account now, so nothing goes unasked there.
      await permissions.forget(a.id, "never");
      await replace(a, { ...now, active: true });
      arrived(a.id);
      return true;
    }
    if (how === "ended") {
      stopped.add(a.id);
      await replace(a, { ...known, lapsed, denied });
      return settle(find(a.id)!);
    }
    if (!a.active) return false;
  }
  const how = await standing(store.key, a);
  const valid = how === "active";
  if (valid && !a.active) {
    stopped.delete(a.id);
    await replace(a, { ...known, active: true });
    arrived(a.id);
  } else if (!valid && a.active) {
    await replace(a, { ...a, active: false, lapsed: true });
    void reseat(a.id);
  } else if (how === "ended" && !a.lapsed) stopped.add(a.id);
  return valid;
}
// Finishes a sign-in even when Marketplace was closed in the meantime.
const watching = new Map<string, symbol>();
async function watch(id: string) {
  const turn = Symbol();
  watching.set(id, turn);
  for (let n = 0; n < 90; n++) {
    await delay(n < 40 ? 3000 : 10000, undefined, { ref: false });
    if (watching.get(id) !== turn) return;
    const done = await inTurn(async () => {
      const a = find(id);
      if (!a) return true;
      const usable = await settle(a);
      return stopped.has(id) || (usable && !find(id)?.next);
    }).catch(() => false);
    if (done) break;
  }
  if (watching.get(id) === turn) watching.delete(id);
}
// Starts a sign-in in the person's browser. watch() finishes it.
async function begin(id: string, url: string) {
  stopped.delete(id);
  void watch(id);
  return { id, url, opened: await openPage(url) };
}
// Composio ended the sign-in of the person themselves. The same one can be renewed.
const renewable = () =>
  !!store.key && typeof store.key !== "string" && turnedAway(store.key);
// A new sign-in to Composio, or a new key. If it is for the same place, every
// account and what each bot may do with it stays. Otherwise nothing changes,
// because those accounts can't be reached from there.
async function signedIn(key: Credential) {
  const before = store.key;
  if (!before) return save({ key, accounts: [] });
  const same =
    typeof before === "string" || typeof key === "string"
      ? typeof before === typeof key && (await reaches(key))
      : key.user === before.user &&
        key.org === before.org &&
        key.project === before.project;
  requireThat(
    same,
    "This is a different Composio account or project, so nothing was changed. Use the one from before, or disconnect Composio first.",
  );
  await save({ ...store, key });
  for (const { id } of store.accounts) void reseat(id);
}
// Whether a key is for the project that has these accounts.
async function reaches(key: Credential) {
  for (const a of store.accounts)
    if ((await standing(key, a)) === "active") return true;
  return !store.accounts.length;
}
async function join(app: App, label: string) {
  const { account, url } = await link(store.key, app.id, label);
  requireThat(
    !store.accounts.some((a) => a.remote === account.remote),
    "That account is already connected.",
  );
  await save({ ...store, accounts: [...store.accounts, account] });
  return begin(account.id, url);
}
async function renew(a: Linked) {
  const { account, url } = await link(store.key, a.app, a.label);
  const { user, remote } = account;
  await replace(
    a,
    a.active || a.lapsed
      ? { ...a, next: { user, remote } }
      : { ...a, user, remote },
  );
  return begin(a.id, url);
}

// The mailboxes a new email can go out from.
const letter = (a: Linked) =>
  appOf(a).actions.find((t) => t.draft === email.draft);
const mailboxes = () =>
  store.accounts.filter((a) => (a.active || a.lapsed) && letter(a));
// One that works, if there is any.
const best = (all: Linked[]): Linked | undefined =>
  all.find((a) => a.active) ?? all[0];
// Whose mailbox it is. The service is asked once, and an email can do without
// the answer.
const looking = new Map<string, Promise<string | undefined>>();
function whose(a: Linked) {
  const { owner } = appOf(a);
  if (a.address || !owner || !a.active) return Promise.resolve(a.address);
  const { id, remote } = a;
  const same = () => {
    const now = find(id);
    return now?.active && now.remote === remote ? now : undefined;
  };
  const known = looking.get(remote);
  if (known) return known;
  const answer = execute(
    store.key,
    a,
    owner,
    {},
    "read",
    async () => requireThat(same()),
    async () => {},
    AbortSignal.timeout(8000),
  )
    .then(async (found) => {
      const address = ownAddress(found);
      await inTurn(async () => {
        const now = same();
        if (now && address) await replace(now, { ...now, address });
      });
      return address;
    })
    .catch(() => undefined)
    .finally(() => looking.delete(remote));
  looking.set(remote, answer);
  return answer;
}
// What the card of an email shows, which depends on the mailbox it goes out from.
// An address nobody knows yet is an empty box there, and “me” is the person's own.
type Seat = Pick<Draft, "account" | "action" | "args">;
const actionOf = ({ action }: Pick<Draft, "action">) =>
  emails.find((t) => t.slug === action)!;
function shownBoxes({ account, action, args }: Seat) {
  const a = account ? find(account) : undefined;
  return Object.fromEntries(
    Object.entries(boxes(actionOf({ action }))).map(([box, k]) => [
      box,
      action === email.slug && box !== "subject" && box !== "body"
        ? (args[k] ?? "").replace(
            /(^|[,;]\s*)me(?=\s*(?:[,;]|$))/g,
            (_, before) => before + (a?.address ?? "You"),
          )
        : (args[k] ?? ""),
    ]),
  );
}
// This mailbox said that its sign-in doesn't cover sending.
const barred = (a: Linked, action: AppAction) =>
  !!a.denied?.includes((action === email ? letter(a) : action)?.slug ?? "");
function seen(draft: Seat): Partial<Step> {
  const { account, args } = draft;
  const a = account ? find(account) : undefined;
  const action = actionOf(draft);
  const box = shownBoxes(draft);
  // A box the person emptied is still there to fill in.
  const own = Object.fromEntries(
    Object.entries(boxes(action)).map(([name, k]) => [k, box[name]]),
  );
  const asked = Object.keys(action.fields)
    .filter((k) => k in own || args[k])
    .map((k): [string, string] => [named(action, k), own[k] ?? args[k]]);
  return {
    service: a ? shown(a) : "Email",
    needs: !a ? "mailbox" : a.active && !barred(a, action) ? null : "signin",
    asked: a ? [["From", a.address ?? shown(a)], ...asked] : asked,
  };
}
// The mailbox of an email that waits was connected, signed out or removed. Its
// card hears about it, in whichever chat it is. One after another, so the last
// word is about how things are now.
let seats: Promise<unknown> = Promise.resolve();
// Which mailbox an email goes out from now. An answer can't move to another one.
function seatOf(draft: Draft) {
  if (draft.account && find(draft.account)) return draft.account;
  return draft.action === email.slug
    ? (best(mailboxes())?.id ?? null)
    : draft.account;
}
const reseat = (id: string) =>
  (seats = seats
    .then(async () => {
      for (const draft of await drafts.waiting()) {
        // An answer can't move to another mailbox.
        const movable = draft.action === email.slug;
        const a =
          (draft.account && find(draft.account)) ||
          (movable ? best(mailboxes()) : undefined);
        const account = a?.id ?? null;
        if (account === draft.account ? account !== id : !movable) continue;
        await drafts.seat(draft, account, (now) => {
          const news = seen(now);
          // What was wrong with this mailbox is over.
          if (account === id && !news.needs) news.result = "";
          return news;
        });
      }
    })
    .catch(() => {}));
// A card that waited for it gets everything it needs at once.
const arrived = (id: string) => void whose(find(id)!).then(() => reseat(id));

// Whether a bot still has the access it started out with.
async function allowed({ conversation, account, revision }: Grant) {
  const { rowCount } = await pool.query(
    "SELECT 1 FROM app_grants g JOIN conversations c ON c.id=g.conversation WHERE g.conversation=$1 AND g.account=$2 AND g.revision=$3 AND c.lifecycle='active'",
    [conversation, account, revision],
  );
  return !!rowCount;
}
// Why the person's own rules keep an email from being written or sent, or
// nothing. Send asks for this again right before it goes out, so a rule that is
// made or taken away in the meantime counts. No rule stands in for Send.
async function ruledOut(
  bot: string,
  a: Linked | undefined,
  action: AppAction,
  args: Record<string, unknown>,
  // The person writes or sends this themselves.
  person: boolean,
) {
  const rules = await mailRules.load(bot, a?.id ?? null);
  if (!rules.drafting && !person) return draftingOff;
  if (!a || (!rules.only && !rules.rules.length)) return "";
  const reach = recipientsOf(action, args, a.address);
  return refusal(
    rules,
    reach.unclear === "self"
      ? recipientsOf(action, args, await whose(a))
      : reach,
    person,
  );
}
// The rules of one bot, for the mailbox an email goes out from or for one that
// is picked in Marketplace. The window never says which mailbox an email has.
async function ruled(bot: string, b: any): Promise<MailRulesView> {
  const place = async () => {
    // Whether it drafts at all doesn't take a mailbox.
    if (b.id === undefined && b.account === undefined) return;
    if (b.id === undefined) {
      const a = typeof b.account === "string" ? find(b.account) : undefined;
      requireThat(a && letter(a));
      return a;
    }
    const draft = await waits(bot, b.id);
    requireThat(draft, "This email isn’t here anymore.");
    return draft.account ? find(draft.account) : undefined;
  };
  const a = await place();
  const name = await mailRules.name(bot);
  requireThat(name);
  if (b.op === "mailRule") {
    // An email can move to another mailbox while its rules are open.
    requireThat(
      b.do === "drafting" || (b.mailbox ?? null) === (a?.id ?? null),
      "This email goes out from another mailbox now. Check its rules again.",
    );
    await mailRules.change(bot, a?.id ?? null, b);
  }
  const { drafting, only, rules } = await mailRules.load(bot, a?.id ?? null);
  return {
    name,
    drafting,
    mailbox: a
      ? {
          id: a.id,
          service: shown(a),
          address: a.address,
          only,
          rules,
          unseen: appOf(a).actions.some((t) => t.draft && !saysWhere(t)),
        }
      : null,
  };
}
// Keeps what an app didn't allow, until it does or there is a new sign-in.
const mark = (id: string, { slug }: AppAction, no: boolean) =>
  inTurn(async () => {
    const a = find(id);
    if (!a || !!a.denied?.includes(slug) === no) return;
    const denied = (a.denied ?? []).filter((s) => s !== slug);
    if (no) denied.push(slug);
    await replace(a, { ...a, denied: denied.length ? denied : undefined });
    void reseat(id);
  }).catch(() => {});
// The change each account is busy with.
const running = new Map<string, Promise<void>>();
type How = {
  // The person does it themselves, so nobody is asked.
  manual?: boolean;
  // It is their own email, which takes no access of the bot.
  own?: boolean;
  // The idea may come from something the bot read. See strayed().
  strayed?: boolean;
  // It was asked for on a call.
  heard?: boolean;
  // Nobody knows what became of the same change earlier in this chat.
  repeat?: boolean;
  // Details from the vault are in this reply.
  shared?: () => boolean;
  going?: Partial<Pick<Going, "asks" | "sent">>;
};
async function run(
  grant: Grant,
  a: Linked,
  action: AppAction,
  args: Record<string, unknown>,
  signal: AbortSignal,
  { manual, own, strayed, heard, repeat, shared, going }: How = {},
) {
  const bot = grant.conversation;
  const key = store.key;
  // What the person's rules say about this now. They can change them while it
  // waits for an answer, so it is asked again right before it goes out.
  const judged = async () => {
    if (manual) return { says: "allow" as const, why: undefined };
    const found = judge(await permissions.load(bot), {
      account: a.id,
      action,
      args: given(action, args),
      level: grant.level,
      strayed,
      shared: shared?.(),
    });
    if (!action.write || found.says === "block") return found;
    const why = [
      found.why,
      heard &&
        found.says === "allow" &&
        "You said this on a call. Check that it was heard right.",
      repeat &&
        `The same change may already have been made earlier. Check ${shown(a)} first, so it isn’t made twice.`,
    ].filter(Boolean);
    return heard || repeat
      ? { says: "ask" as const, why: why.join(" ") || undefined }
      : found;
  };
  const { says, why } = await judged();
  if (says === "block") {
    await permissions.log(bot, "blocked", action.title, service(a));
    throw new ConnectionError(why!);
  }
  // Its details can change meanwhile. Another sign-in makes it another account.
  const current = () => {
    const now = find(a.id);
    return now?.remote === a.remote && now.user === a.user ? now : undefined;
  };
  let asked = false;
  const call: typeof request = (...args) => {
    asked = true;
    return request(...args);
  };
  const check = async () => {
    requireThat(!find(a.id)?.lapsed, again(a, manual));
    requireThat(
      (own || (await allowed(grant))) && store.key === key && current()?.active,
    );
    const now = await judged();
    requireThat(now.says !== "block", now.why);
    requireThat(
      now.says === "allow" || says === "ask",
      "The permissions for this changed, so nothing was done. Ask again.",
    );
    if (!isMailAction(action)) return;
    // Only the person sends an email. See answered().
    requireThat(manual || !action.draft);
    const no = await ruledOut(bot, a, action, args, !!manual);
    requireThat(!no, no);
  };
  const approve = () =>
    permissions.ask(
      bot,
      { title: action.title, service: service(a), why },
      signal,
      going?.asks,
    );
  const sent = async () => {
    await going?.sent?.();
    if (!manual && says === "allow")
      void permissions.log(bot, "unasked", action.title, service(a));
  };
  // Reads can overlap. Changes to one account happen one at a time. A person can
  // send several emails in a row, and each waits for the one before.
  let free = () => {};
  if (action.write) {
    while (manual && running.has(a.id)) await running.get(a.id);
    requireThat(
      !running.has(a.id),
      "This account is busy. Wait for the previous change.",
    );
    running.set(a.id, new Promise((ok) => (free = ok)));
  }
  try {
    const output = await execute(
      key,
      a,
      action,
      args,
      grant.level,
      check,
      approve,
      signal,
      call,
      sent,
      says === "ask",
    );
    // It is allowed after all.
    if (current()?.denied?.includes(action.slug))
      await mark(a.id, action, false);
    return output;
  } catch (error) {
    if (!asked || signal.aborted || error instanceof Unreachable) throw error;
    const known = error instanceof Failed || error instanceof Unchanged;
    // An expired or withdrawn sign-in looks like any other refusal.
    const usable = await inTurn(async () => {
      const now = current();
      return !now || settle(now);
    }).catch(() => true);
    if (!usable) {
      const signin = again(a, manual);
      throw error instanceof NotSent
        ? new NotSent("Nothing was changed. " + signin)
        : new ConnectionError(
            (action.write ? (error as Error).message + " " : "") + signin,
          );
    }
    if (!known) throw error;
    // Composio sees nothing wrong with the sign-in, but the app does. Then only
    // the person can put it right, so Marketplace and the card offer it.
    if (current() && ["scope", "signin"].includes(error.kind))
      await mark(a.id, action, true);
    const { kind } = error;
    throw error instanceof Unchanged
      ? new NotSent(explain(kind, shown(a), true))
      : new ConnectionError(explain(kind, shown(a), false, error.detail));
  } finally {
    if (action.write) running.delete(a.id);
    free();
  }
}
const waits = async (bot: string, id: unknown) =>
  typeof id === "string" && /^[0-9a-f-]{36}$/.test(id)
    ? drafts.find(bot, id)
    : undefined;
// The person decided about an email. It goes out once, however often and in how
// many windows they press. The card hears what becomes of it. False if this is
// no email but a question about something else.
type Answered = {
  id?: unknown;
  allow?: unknown;
  // The address, for an email that came without one.
  to?: unknown;
  // The version of the card they had in front of them, and what they had
  // changed there since.
  revision?: unknown;
  edits?: unknown;
};
const closed = (state: Draft["state"]) =>
  state === "sending"
    ? "This email is already on its way. A second answer changes nothing."
    : state === "sent"
      ? "This email was already sent. A second answer changes nothing."
      : state === "unsure"
        ? "This email may already have been sent. A second answer changes nothing."
        : state === "replaced"
          ? "There is a newer version of this email, so this one wasn’t sent."
          : "This email was already discarded, so nothing was sent.";
async function answered(
  bot: string,
  { id, allow, to, revision, edits }: Answered,
) {
  let draft = await waits(bot, id);
  if (!draft) return false;
  const send = allow === true;
  if (send && draft.state === "open") {
    const action = actionOf(draft);
    const changes =
      edits ??
      (typeof to === "string" && !shownBoxes(draft).to
        ? { to: { was: "", now: to } }
        : {});
    const args = edited(draft, action, shownBoxes(draft), changes);
    draft = { ...draft, args: final({ args }, action) };
    const missing = lacks(draft, action);
    requireThat(!missing, missing);
    const a = draft.account ? find(draft.account) : undefined;
    const no = await ruledOut(bot, a, action, draft.args, true);
    requireThat(!no, no);
  }
  const moved = send
    ? await drafts.move(
        draft,
        "open",
        "sending",
        {
          state: "sending",
          result: "",
          asked: seen(draft).asked,
        },
        revision,
      )
    : await drafts.move(draft, "open", "discarded", { state: "declined" });
  if (!moved) {
    const { state } = (await waits(bot, id)) ?? draft;
    throw new ConnectionError(
      state === "open"
        ? "Check the updated email before sending. Nothing was sent."
        : closed(state),
    );
  }
  // Never who it went to.
  await permissions.log(
    bot,
    send ? "allowed" : "declined",
    actionOf(draft).title,
    seen(draft).service,
  );
  // Whoever pressed Send doesn't have to stay for it.
  if (send) void deliver(bot, moved.now).catch(() => {});
  return { revision: moved.revision };
}
// The person changed something on the card. It is kept as it is, also while it
// can't go out like that yet.
async function change(bot: string, { id, revision, edits }: Answered) {
  for (let i = 0; i < 5; i++) {
    const draft = await waits(bot, id);
    requireThat(draft, "This email doesn’t wait anymore.");
    if (draft.state !== "open")
      throw new ConnectionError(
        draft.state === "replaced"
          ? "There is a newer version of this email, so your last change isn’t in it."
          : closed(draft.state),
      );
    const args = edited(draft, actionOf(draft), shownBoxes(draft), edits);
    const kept = await drafts.edit(
      draft,
      args,
      // Whatever was wrong is over, or comes up again.
      (now) => ({ asked: seen(now).asked, result: "" }),
      revision,
    );
    if (kept)
      return {
        revision: kept.revision,
        current: kept.current,
        boxes: shownBoxes(kept.now),
      };
    // Its mailbox or its words changed in this very moment, so look again.
  }
  throw new ConnectionError("Couldn’t keep your change. Try again.");
}
// They didn't mean to discard it. It waits again as it was, and only Send sends.
async function restore(bot: string, { id, revision }: Answered) {
  requireThat(
    !locked,
    "Unlock your keychain and restart Posse, then undo this again.",
  );
  // In line with news about mailboxes, so its card starts with the right one.
  const next = seats.then(async () => {
    const draft = await waits(bot, id);
    requireThat(draft, "This email isn’t here anymore.");
    requireThat(
      draft.state !== "open",
      "This email is already back. Nothing was sent.",
    );
    if (draft.state !== "discarded")
      throw new ConnectionError(closed(draft.state));
    const newer = async () =>
      outdated(draft, await drafts.latest(bot), actionOf(draft));
    requireThat(
      !(await newer()),
      "There is a newer version of this email, so this one stays discarded.",
    );
    const account = seatOf(draft);
    const back = await drafts.reopen(
      draft,
      account,
      { ...seen({ ...draft, account }), state: "draft", result: "" },
      revision,
    );
    requireThat(
      back,
      "This email changed in the meantime. Check it and try again.",
    );
    // The bot showed a newer one in this very moment.
    if (await newer())
      await drafts.move(back.now, "open", "replaced", { state: "replaced" });
    return { revision: back.revision };
  });
  seats = next.catch(() => {});
  return next;
}
async function deliver(bot: string, draft: Draft) {
  let out = false;
  // What is new about its card once this is over.
  let news = (): Partial<Step> => ({});
  try {
    requireThat(
      !locked,
      "Unlock your keychain and restart Posse, then send it again.",
    );
    const id = draft.account ?? "";
    const a = find(id);
    requireThat(
      a,
      draft.account
        ? "This account isn’t connected anymore, so nothing was sent."
        : "Connect a mailbox first, then send it.",
    );
    news = () => seen(draft);
    // It may have waited for days. Asking first keeps an ended sign-in from
    // looking like an email that may have gone out.
    requireThat(
      await inTurn(async () => {
        const now = find(id);
        return !!now?.active && now.remote === a.remote && settle(now);
      }),
      `${appOf(a).name} ended this sign-in, so nothing was sent. Sign in again, then send it.`,
    );
    let { args } = draft;
    let action = appOf(a).actions.find((t) => t.slug === draft.action);
    let everyone = reviewed(draft, actionOf(draft));
    if (draft.action === email.slug) {
      if (Object.values(everyone).flat().includes("me")) {
        const address = await whose(find(id)!);
        requireThat(
          address,
          "Couldn’t find out your own address, so nothing was sent. Try again in a moment.",
        );
        everyone = reviewed(draft, email, address);
      }
      const { to, cc, bcc } = everyone;
      action = letter(a);
      requireThat(action);
      args = fitted(action, {
        ...args,
        to: asLine(to),
        cc: asLine(cc),
        bcc: asLine(bcc),
      });
    }
    requireThat(action);
    // What the mailbox is asked to do is read back once more. It goes to exactly
    // the people on the card, each in the box they were in, or to nobody.
    requireThat(
      sameEnvelope(envelope(inputs(action, args)), everyone),
      "The addresses didn’t match this card, so nothing was sent. Check them and try again.",
    );
    // A renewal can replace the remote mailbox under the same local ID
    // while we check the sign-in or look up the person's own address.
    const current = find(id);
    requireThat(
      current && current.remote === a.remote && current.user === a.user,
      "The mailbox changed. Check the updated email before sending. Nothing was sent.",
    );
    // Nobody but the person sends an email, so it doesn't matter what this bot
    // may do in the mailbox.
    await run(
      { conversation: bot, account: id, level: "ask", revision: "" },
      current,
      action,
      args,
      AbortSignal.timeout(180000),
      {
        manual: true,
        own: true,
        going: { sent: async () => void (out = true) },
      },
    );
  } catch (e) {
    // Once it had gone out, nobody can say. Before that, it simply waits again.
    // The mailbox can also have said no, and then it certainly didn't.
    await (out && !(e instanceof NotSent)
      ? drafts.move(draft, "sending", "unsure", { state: "unsure" })
      : drafts.move(draft, "sending", "open", {
          ...news(),
          state: "draft",
          result:
            e instanceof ConnectionError
              ? e.message.replace(/^Nothing was changed/, "Nothing was sent")
              : "This didn’t work, so nothing was sent. Try again.",
        }));
    // Its card can offer another mailbox.
    if (!find(draft.account ?? "")) void reseat(draft.account ?? "");
    return;
  }
  // The own address may only have come up now.
  const own = find(draft.account ?? "")?.address;
  await drafts.move(draft, "sending", "sent", {
    ...news(),
    state: "done",
    outcome: await sentEmail(draft, actionOf(draft), own),
  });
}
// What a bot hears about the emails it showed in this chat.
export const shownEmails = async (bot: string) =>
  [
    told(await drafts.latest(bot), emails),
    !(await mailRules.load(bot, null)).drafting &&
      "[Posse: The person turned off email drafts for you, so there is no card for an email. If they want one, say so in one sentence, and that they can turn it on again in Settings, under Permissions. Don’t type the email out.]",
  ]
    .filter(Boolean)
    .join("\n\n");
// Only ordinary, owner-initiated chat turns get these tools. Each call checks
// the current grant again after approval and session creation.
export async function appTools(
  bot: string,
  reply: string,
  turn: Turn,
): Promise<Tool[]> {
  const grants: Grant[] = (
    await pool.query("SELECT * FROM app_grants WHERE conversation=$1", [bot])
  ).rows;
  const { drafting } = await mailRules.load(bot, null);
  const { rules } = await permissions.load(bot);
  const blocked = (account: string, { slug }: AppAction) =>
    rules.some(
      (r) =>
        r.effect === "block" && r.account === account && r.subject === slug,
    );
  const usable = store.accounts.flatMap((a) => {
    const grant = grants.find((g) => g.account === a.id);
    // A bot can still say what is wrong when only the sign-in is missing.
    if (!grant || (!a.active && !a.lapsed)) return [];
    const actions = appOf(a).actions.filter(
      (action) =>
        // A new email needs no access. An answer only takes reading, because the
        // person sends it.
        action.draft !== email.draft &&
        !blocked(a.id, action) &&
        (drafting || !isMailAction(action)) &&
        (!action.write || !!action.draft || grant.level !== "read") &&
        (!action.folder || asksForFolder(turn.message)),
    );
    return actions.length ? [{ a, grant, actions }] : [];
  });
  const waiting = (await drafts.latest(bot)).filter((d) => d.state === "open");
  // The same boxes, and which older card an email takes the place of.
  const withOlder = (boxes: Tool["parameters"]): Tool["parameters"] =>
    waiting.length
      ? {
          ...boxes,
          properties: {
            ...boxes.properties,
            replaces: {
              type: "string",
              enum: waiting.map(handle),
              description:
                "Only for a new version of an email that still waits here: its id. The older card then closes",
            },
          },
        }
      : boxes;
  // A model may retry after a timeout or refusal. A new chat turn is
  // required to repeat the same change, even with full access.
  const attempts = new Set<string>();
  const once = (
    account: string,
    action: AppAction,
    args: Record<string, unknown>,
    repeated: string,
  ) => {
    const values = given(action, args);
    const fingerprint = JSON.stringify([
      account,
      action.slug,
      ...Object.keys(action.fields).map((k) => values[k]),
    ]);
    requireThat(!attempts.has(fingerprint), repeated);
    attempts.add(fingerprint);
    return values;
  };
  // Puts an email on its card. Nothing goes out from here, whatever the bot may
  // do otherwise. See answered().
  async function show(
    a: Linked | undefined,
    action: AppAction,
    args: Record<string, unknown>,
    replaces: unknown,
    going?: Going,
  ) {
    requireThat(going);
    // Once is enough for the card to say whose mailbox it is from then on.
    if (a) await whose(find(a.id) ?? a);
    const no = await ruledOut(bot, a && (find(a.id) ?? a), action, args, false);
    requireThat(!no, no);
    const values = once(
      a?.id ?? "",
      action,
      args,
      "This email is already on its card. Don’t show it twice.",
    );
    const first = {
      id: randomUUID(),
      run: reply,
      step: going.n,
      account: a?.id ?? null,
      action: action.slug,
      args: values,
    };
    const before = older(await drafts.latest(bot), first, action, replaces);
    // What the person changed on the older card isn't lost.
    const keep = (from: Draft) => {
      const { args, kept } = keeping(from, first, action, turn.message);
      return { args, kept, written: kept.length ? values : null };
    };
    let { kept, ...words } = before
      ? keep(before)
      : { args: values, kept: [], written: null };
    let draft = { ...first, ...words };
    const { requested, suggested } = origin(
      turn,
      draft,
      action,
      await drafts.shown(bot, reply),
      before,
      a && find(a.id)?.address,
    );
    await drafts.add(draft);
    try {
      await going.leaves({
        ...seen(draft),
        ask: draft.id,
        requested,
        why: suggested ? suggestion.text : undefined,
      });
    } catch (e) {
      await drafts.drop(draft.id);
      throw e;
    }
    // The older one could have been brought back in this very moment.
    const earlier =
      before ?? older(await drafts.latest(bot), first, action, replaces);
    const over =
      earlier &&
      (await drafts.move(earlier, "open", "replaced", { state: "replaced" }));
    // They were still typing on the older card until it closed.
    if (
      over &&
      (!before || JSON.stringify(over.now.args) !== JSON.stringify(before.args))
    ) {
      ({ kept, ...words } = keep(over.now));
      const now = await drafts.find(bot, draft.id);
      const later =
        now &&
        (await drafts.edit(
          now,
          words.args,
          (n) => ({ asked: seen(n).asked }),
          undefined,
        ));
      if (later) draft = { ...draft, ...words };
    }
    const { needs } = seen(draft);
    // Only what the bot wrote itself, never what the person added.
    const half = unfinished(first, action);
    const missing = [
      needs === "mailbox" && "a mailbox to send it from",
      needs === "signin" && "a new sign-in to their mailbox",
      action === email && !draft.args.to && "the address",
      half.length && `the whole address of ${half.join(", ")}`,
    ].filter(Boolean);
    return (
      "The person now sees this email on a card, with Discard and Send. It has not been sent, and only they can send it. " +
      (missing.length
        ? `The card also asks them for ${missing.join(" and ")}, so don’t bring that up. `
        : "") +
      (earlier ? "The older card is closed. " : "") +
      (kept.length
        ? `They had changed the ${kept
            .map(
              (box) =>
                ({
                  to: "address",
                  cc: "Cc",
                  bcc: "Bcc",
                  subject: "subject",
                  body: "text",
                })[box],
            )
            .join(" and the ")} on it themselves, and that was kept. `
        : "") +
      looks(draft.args[boxes(action).body!]) +
      "Don’t repeat what it says and don’t ask whether to send it. One short sentence is enough, such as what it is about. Don’t say that it is ready, that it waits or that it was sent, because the card says how it stands and that changes."
    );
  }
  // An answer belongs to the mailbox the email came in, where the bot found it.
  async function answer(
    { a, grant }: (typeof usable)[number],
    action: AppAction,
    { replaces, ...args }: Record<string, unknown>,
    going?: Going,
  ) {
    // What the service would turn down can still be put right here.
    inputs(action, args);
    const own = boxes(action);
    for (const key of [own.to, own.cc, own.bcc])
      if (key && args[key]) args[key] = asLine(people(String(args[key])));
    requireThat(
      turn.known === undefined || addressed(action, args, turn.known),
      "Where this goes isn’t in the chat, so it wasn’t shown.",
    );
    requireThat(await allowed(grant));
    return show(a, action, args, replaces, going);
  }
  // Every bot can write a new one, with or without a mailbox.
  const from = mailboxes();
  const write: Tool = {
    name: email.draft!,
    service: "Email",
    shows: true,
    step: "Writing an email…",
    description: purpose(email) + ".",
    parameters: withOlder({
      ...parameters(email),
      ...(from.length > 1 && {
        properties: {
          ...parameters(email).properties,
          from: {
            type: "string",
            enum: from.map(service),
            description: "Only if they said which mailbox it goes out from",
          },
        },
      }),
    }),
    about: ({ to, cc, bcc, subject, body }) =>
      about(email, { to, cc, bcc, subject, body }),
    async run({ from: named, replaces, ...args }, _signal, going) {
      const said = turn.message + "\n" + turn.earlier;
      // Whoever is named above the text counts as well.
      const { text, ...above } = unheaded(String(args.body ?? ""));
      const sent = onceEach(
        Object.fromEntries(
          goes.map((box) => [
            box,
            [above[box], args[box]].map((all) =>
              recipient(all, said, turn.known, box),
            ),
          ]),
        ),
      );
      requireThat(
        !/[\r\n]/.test(String(args.subject)),
        "Use a single-line subject.",
      );
      // The one they named, or else one this bot can use itself.
      const all = mailboxes();
      const its = all.filter((a) => grants.some((g) => g.account === a.id));
      const a = all.find((a) => service(a) === named) ?? best(its) ?? best(all);
      return show(
        a,
        email,
        {
          ...args,
          to: undefined,
          cc: undefined,
          bcc: undefined,
          ...sent,
          body: text,
        },
        replaces,
        going,
      );
    },
  };
  const start = async (
    u: (typeof usable)[number],
    action: AppAction,
    args: Record<string, unknown>,
    signal: AbortSignal,
    going?: Going,
  ) => {
    if (action.draft) return answer(u, action, args, going);
    requireThat(turn.known === undefined, "Only an email can be shown now.");
    const { a, grant } = u;
    if (action.write)
      once(
        a.id,
        action,
        args,
        "Already requested in this turn. Check the app before trying again.",
      );
    const doubtful = strayed(action, args, turn);
    const repeat =
      action.write &&
      (await unsettled(bot, reply, appOf(a).name, about(action, args)));
    // From here on, what this answer does may come from someone else.
    if (!action.write) turn.outside = true;
    return run(grant, a, action, args, signal, {
      strayed: doubtful,
      heard: turn.heard,
      repeat,
      shared: () => !!turn.shared,
      going,
    });
  };
  // Said once for each account. Without it a bot says that it did something it
  // has no tool for, or that nobody could.
  const limits = ({ a, grant }: (typeof usable)[number]) => {
    const { cannot, actions } = appOf(a);
    const locked =
      grant.level === "read" && actions.some((t) => t.write && !t.draft);
    return ` Only the listed actions work with ${service(a)}. ${cannot ? `Posse can’t ${cannot} there. ` : ""}${locked ? "The person gave you read access only, and can allow changes in Marketplace. " : ""}If they ask for anything else, say that you can’t do it here and never say it was done.`;
  };
  const careful =
    "Changes the account. Only on the person's explicit request. Never retry automatically.";
  if (usable.reduce((n, u) => n + u.actions.length, 0) > 60) {
    const each = usable.map((u): Tool => {
      const { description, parameters } = combined(u.actions);
      const write = u.actions.some((action) => action.write && !action.draft);
      const shows = u.actions.some((action) => action.draft);
      return {
        name: toolName(u.a.app.toUpperCase(), u.a.id),
        service: shown(u.a),
        write,
        shows,
        description: `${service(u.a)}. Choose one action and give only its fields.${write ? " For the ones that change the account: " + careful : ""}${limits(u)}\n${description}`,
        parameters: shows ? withOlder(parameters) : parameters,
        about({ action: name, ...args }) {
          const action = u.actions.find((t) => known(t) === name);
          return action
            ? about(action, args)
            : { title: "Use " + appOf(u.a).name };
        },
        async run({ action: name, ...args }, signal, going) {
          const action = u.actions.find((t) => known(t) === name);
          requireThat(action, "Choose one of the listed actions.");
          // Models often send every box. Empty ones mean nothing.
          return start(
            u,
            action,
            Object.fromEntries(
              Object.entries(args).filter(([, v]) => v !== ""),
            ),
            signal,
            going,
          );
        },
      };
    });
    return [...(drafting ? [write] : []), ...each];
  }
  const each = usable.flatMap((u) =>
    u.actions.map((action, i): Tool => ({
      name: toolName(known(action), u.a.id),
      service: shown(u.a),
      ...(action.draft
        ? {
            shows: true,
            step: "Writing an email…",
            description: `${service(u.a)}. ${purpose(action)}.${i ? "" : limits(u)}`,
            parameters: withOlder(parameters(action)),
          }
        : {
            write: action.write,
            description: `${service(u.a)}. ${purpose(action)}. ${action.write ? careful : "Only reads."}${i ? "" : limits(u)}`,
            parameters: parameters(action),
          }),
      about: (args) => about(action, args),
      run: async (args, signal, going) => start(u, action, args, signal, going),
    })),
  );
  return [...(drafting ? [write] : []), ...each];
}
// What an email still needs, right from its card: a sign-in to the mailbox it
// goes out from, or to the first one. The rest happens in the browser, and then
// the card says Send. Without a Composio account there is more to it, so the
// window goes to Marketplace.
async function connect(bot: string, id: unknown, app: unknown) {
  const draft = await waits(bot, id);
  requireThat(draft?.state === "open", "This email doesn’t wait anymore.");
  const own = draft.account ? find(draft.account) : undefined;
  const wanted = own ? appOf(own) : apps.find((t) => t.id === app && t.owner);
  requireThat(wanted);
  if (!store.key) return { setup: wanted.id };
  // It may have been finished in the meantime, while nobody was looking.
  const begun =
    own ?? store.accounts.find((a) => a.app === wanted.id && !a.active);
  const ready = best(own ? [own] : mailboxes());
  const missing = !!own && barred(own, actionOf(draft));
  if (
    (ready?.active && !missing) ||
    (begun &&
      (await settle(begun)) &&
      !barred(find(begun.id)!, actionOf(draft)))
  ) {
    await reseat(draft.account ?? "");
    return {};
  }
  return {
    link: await (begun
      ? renew(find(begun.id) ?? begun)
      : join(wanted, unused(wanted.id, "Personal"))),
  };
}
export async function connectedApps(bot: string, b: any) {
  if (b.op === "decide") {
    const moved = await answered(bot, b);
    if (!moved) approvals.decide(bot, b.id, b.allow);
    return moved || {};
  }
  if (b.op === "edit") return change(bot, b);
  if (b.op === "restore") return restore(bot, b);
  if (b.op === "state" && b.policy === true)
    return permissions.view(bot, b.before);
  if (b.op === "policyChange") {
    // In line with other changes to access.
    await inTurn(() =>
      permissions.change(bot, b, (id) => {
        const a = typeof id === "string" ? find(id) : undefined;
        return a && (a.active || b.do === "remove")
          ? { app: appOf(a), service: service(a) }
          : undefined;
      }),
    );
    return permissions.view(bot);
  }
  requireThat(
    !locked,
    "Unlock your keychain and restart Posse to access connected apps.",
  );
  if (b.op === "state") return state();
  if (b.op === "mailRules" || b.op === "mailRule") return ruled(bot, b);
  if (b.op === "connect") return inTurn(() => connect(bot, b.id, b.app));
  if (b.op === "cancelLogin") {
    requireThat(typeof b.attempt === "string" && !!b.attempt);
    login.cancel(b.attempt);
    return state();
  }
  if (b.op === "manual") {
    const a = find(b.id);
    requireThat(!a?.lapsed, a && again(a, true));
    requireThat(a?.active);
    const grant: Grant | undefined = (
      await pool.query(
        "SELECT * FROM app_grants WHERE conversation=$1 AND account=$2 AND revision=$3",
        [bot, a.id, b.revision],
      )
    ).rows[0];
    const action = appOf(a).actions.find((t) => t.slug === b.slug);
    requireThat(grant && action && (!action.write || b.confirmed === true));
    // They typed this into plain boxes, so nothing in it is formatting.
    const args = { ...b.args };
    for (const k of Object.keys(action.fields))
      if (field(action, k).as === "mail" && typeof args[k] === "string")
        args[k] = literal(args[k]);
    return {
      output: await run(grant, a, action, args, AbortSignal.timeout(60000), {
        manual: true,
      }),
    };
  }
  return inTurn(async () => {
    const a = find(b.id);
    if (b.op === "signin") {
      requireThat(!store.key || renewable());
      const start = await login.begin();
      return { ...(await state()), opened: await openPage(start.url) };
    } else if (b.op === "pollLogin") {
      if (store.key && !renewable()) return state();
      requireThat(typeof b.attempt === "string");
      const personal = await login.advance(b.attempt, b.org);
      if (personal) await signedIn(personal);
    } else if (b.op === "available" || b.op === "adopt") {
      const key = store.key;
      requireThat(
        typeof key !== "string" && apps.some((app) => app.id === b.app),
      );
      const choices = (await personalAccounts(key, b.app)).filter(
        (c) => !store.accounts.some((a) => a.remote === c.remote),
      );
      if (b.op === "available") return { ...(await state()), choices };
      const choice = choices.find((c) => c.remote === b.remote);
      requireThat(choice);
      const id = randomUUID();
      await save({
        key,
        accounts: [
          ...store.accounts,
          {
            id,
            app: b.app,
            user: key.user,
            remote: choice.remote,
            label: unused(b.app, choice.label),
            active: true,
          },
        ],
      });
      arrived(id);
    } else if (b.op === "dashboard") {
      requireThat(
        await openPage(
          "https://dashboard.composio.dev/~/project/settings/api-keys",
        ),
        "Open dashboard.composio.dev in your browser and go to Project Settings → API Keys.",
      );
    } else if (b.op === "key") {
      requireThat(
        !store.key || (typeof store.key === "string" && turnedAway(store.key)),
        "Remove the current project before switching.",
      );
      await validateKey(b.key);
      login.cancel();
      await signedIn(b.key);
    } else if (b.op === "forget") {
      login.cancel();
      await save({ key: "", accounts: [] });
      await pool.query("DELETE FROM app_grants");
      await mailRules.forget();
      await permissions.forget();
      await reseat("");
    } else if (b.op === "link") {
      const app = apps.find((t) => t.id === b.app);
      requireThat(app);
      // A name only matters once there are several.
      const label = b.label || unused(app.id, "Personal");
      requireThat(
        store.key &&
          typeof label === "string" &&
          /^[\p{L}\p{N} ._-]{1,32}$/u.test(label) &&
          label === label.trim(),
        "Choose a short account name, such as Work.",
      );
      requireThat(
        unused(app.id, label) === label,
        "Choose a different name for this account.",
      );
      const link = await join(app, label);
      return { ...(await state()), link };
    } else {
      requireThat(a);
      if (b.op === "remove") {
        await save({
          ...store,
          accounts: store.accounts.filter((item) => item !== a),
        });
        await pool.query("DELETE FROM app_grants WHERE account=$1", [a.id]);
        await mailRules.forget(a.id);
        await permissions.forget(a.id);
        await reseat(a.id);
      } else if (b.op === "check") {
        // Whether the app allows more by now only shows when it is asked again.
        if ((await settle(a)) && find(a.id)?.denied) {
          const now = find(a.id)!;
          await replace(now, { ...now, denied: undefined });
          void reseat(a.id);
        }
        return { ...(await state()), checked: a.id };
      } else if (b.op === "renew") {
        requireThat(!a.active || a.denied);
        const link = await renew(a);
        return { ...(await state()), link };
      } else if (b.op === "access") {
        requireThat(
          a.active &&
            typeof b.level === "string" &&
            Object.hasOwn(levels, b.level),
        );
        const result =
          b.level === "off"
            ? await pool.query(
                "DELETE FROM app_grants WHERE conversation=$1 AND account=$2 AND revision=$3",
                [bot, a.id, b.revision],
              )
            : b.revision
              ? await pool.query(
                  "UPDATE app_grants SET level=$1,revision=$2 WHERE conversation=$3 AND account=$4 AND revision=$5",
                  [b.level, randomUUID(), bot, a.id, b.revision],
                )
              : await pool.query(
                  "INSERT INTO app_grants(conversation,account,level,revision) SELECT id,$2,$3,$4 FROM conversations WHERE id=$1 AND generation=$5 AND lifecycle='active' ON CONFLICT DO NOTHING",
                  [bot, a.id, b.level, randomUUID(), b.generation],
                );
        requireThat(result.rowCount);
        await permissions.log(
          bot,
          "setting",
          levels[b.level as keyof typeof levels],
          service(a),
        );
      } else throw new ConnectionError("Unknown connected app action.");
    }
    return state();
  });
}
