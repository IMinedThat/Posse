import { useEscape } from "./escape.ts";
import { useEffect, useId, useState, type ReactNode } from "react";
import { ArrowLeft, ChevronRight, Search } from "lucide-react";
import { apps } from "../controller/app-catalog.ts";
import {
  field,
  levels,
  type Level,
  shelves,
  type App,
  type AppAccount,
  type AppState,
  type Grant,
  type AppAction,
} from "../controller/app-actions.ts";
import { official } from "../controller/official.ts";
import { onPlan } from "../controller/providers.ts";
import { Mark } from "./connector-logos.tsx";
import { MailRulesPanel } from "./mail-rules-panel.tsx";
import "./connected-apps.css";

const entryOf = (app: App) => official.find((e) => e.name === app.name);
export const shelfOf = (app: App) => app.shelf ?? entryOf(app)!.group;
const listing = (app: App, write: boolean) =>
  app.actions
    .filter((t) => t.write === write)
    .map((t) => t.title)
    .join(" · ");
// Short rows with a name each, so nobody has to read a whole paragraph to find
// the one thing they wonder about.
type Row = [name: string, says: string, more?: string];
export function Facts({ title, rows }: { title?: ReactNode; rows: Row[] }) {
  const id = useId();
  return (
    <div
      className="facts"
      {...(title && { role: "group", "aria-labelledby": id })}
    >
      {title && <h4 id={id}>{title}</h4>}
      <dl>
        {rows.map(([name, says, more]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>
              {says}
              {more && <small>{more}</small>}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
// What one bot can do with one account. It says what the controller does and
// decides nothing.
export function abilities(
  app: App,
  level: Level,
  plan: boolean,
  // The person turned off email drafts for this bot.
  undrafted = false,
): Row[] {
  const mail = app.actions.some((t) => t.draft);
  const reads = level !== "off";
  // Other models have no part in this. The person can still run an action.
  const used = plan ? "Yes" : "Only when you run it below";
  const changes = {
    off: "No",
    read: "No",
    ask: plan ? "Asks you each time" : "Only when you run it below",
    full: plan ? "Yes, without asking" : "Only when you run it below",
  }[level];
  const strays =
    level === "full" && plan
      ? "It still asks if the idea seems to come from something it read."
      : undefined;
  if (!mail)
    return [
      ["Read", reads ? used : "No"],
      ...(app.actions.some((t) => t.write)
        ? [["Make changes", changes, strays] as Row]
        : []),
    ];
  const others = app.actions.filter((t) => t.write && !t.draft);
  return [
    [
      "Write a new email",
      !plan
        ? "No, not with its model"
        : undrafted
          ? "No, you turned drafts off"
          : "Yes, on a card in its chat",
      plan && !undrafted ? "This takes no access to the mailbox." : undefined,
    ],
    ["Read and search", reads ? used : "No", listing(app, false)],
    [
      "Answer an email",
      !plan
        ? "No, not with its model"
        : undrafted
          ? "No, you turned drafts off"
          : reads
            ? "Yes, on a card in its chat"
            : "No, it can’t read the mailbox",
    ],
    ["Send", "Only you, with Send on the card"],
    [
      "Other changes",
      changes,
      others.map((t) => t.title).join(" · ") + (strays ? ". " + strays : ""),
    ],
  ];
}
// A bot without access can still write an email, so that isn’t “no access”.
const accessName = (app: App, level: Level) =>
  level === "off" && app.actions.some((t) => t.draft)
    ? "Can’t read this mailbox"
    : levels[level];
// What one bot may do with one account, here and in Settings. Only full access
// takes a second yes. Posse checks each level again before anything happens.
export function AppAccess({
  app,
  account,
  bot,
  grant,
  busy,
  undrafted,
  folded,
  allow,
}: {
  app: App;
  account: AppAccount;
  bot: { name: string; generation?: number; auth?: string };
  grant?: Grant;
  busy: boolean;
  undrafted: boolean;
  // Leaves the details for whoever asks for them.
  folded?: boolean;
  allow: (level: Level) => void;
}) {
  const [sure, ask] = useState(false);
  useEscape(sure, () => ask(false));
  const level = grant?.level ?? "off";
  const mail = app.actions.some((t) => t.draft);
  const writes = app.actions.some((t) => t.write);
  const rows = abilities(app, level, onPlan(bot.auth), undrafted);
  const title = `What ${bot.name} can do with ${account.label}`;
  return (
    <>
      <label>
        Access for {bot.name}
        <select
          disabled={busy || bot.generation === undefined}
          value={level}
          onChange={(e) => {
            const next = e.target.value as Level;
            ask(next === "full");
            if (next !== "full") allow(next);
          }}
        >
          {(Object.keys(levels) as Level[])
            .filter((k) => writes || k === "off" || k === "read")
            .map((k) => (
              <option key={k} value={k}>
                {accessName(app, k)}
              </option>
            ))}
        </select>
      </label>
      {sure && (
        <>
          <small>
            Allow {bot.name} to perform all listed actions on {account.label}{" "}
            without asking, including external changes? If a change seems to
            come from something it read, and not from you, Posse still asks.
            {mail && " Emails still wait for you to press Send."}
          </small>
          <div className="actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                ask(false);
                allow("full");
              }}
            >
              Allow without asking
            </button>
            <button type="button" onClick={() => ask(false)}>
              Cancel
            </button>
          </div>
        </>
      )}
      {folded ? (
        <details>
          <summary>{title}</summary>
          <Facts rows={rows} />
        </details>
      ) : (
        <Facts title={title} rows={rows} />
      )}
    </>
  );
}
// Whether only the person can get an account going again, and what a list says.
export const troubled = (a: AppAccount) =>
  a.lapsed
    ? "Needs a new sign-in"
    : a.active && a.denied
      ? "Missing a permission"
      : "";
// What Posse is sure of about one account, and what helps.
function Standing({
  account,
  app,
  keeps,
}: {
  account: AppAccount;
  app: App;
  // The bots that get their access back.
  keeps?: string;
}) {
  const { active, denied, lapsed, stopped } = account;
  const ended =
    stopped &&
    "The last sign-in was cancelled, refused or ran out of time, so it changed nothing. ";
  if (active && denied) {
    const names = [...app.actions, ...(app.owner ? [app.owner] : [])]
      .filter((t) => denied.includes(t.slug))
      .map((t) => t.title);
    return (
      <small role="alert">
        {ended}
        {app.name} didn’t allow: {names.join(", ") || "an action"}. Sign in
        again with the same account and allow everything it asks for. What works
        now keeps working until then.
      </small>
    );
  }
  if (active) return ended ? <small role="status">{ended}</small> : null;
  return (
    <small>
      {ended}
      {lapsed
        ? `${app.name} ended this sign-in. Use the same account again${
            keeps ? " and " + keeps + " keeps its access." : "."
          }`
        : ended
          ? "Start again when you’re ready."
          : "Nothing is connected yet. Start again when you’re ready."}
    </small>
  );
}
// The address comes from the service. The name beside it is whatever the person
// typed, so it says nothing about whose mailbox this is.
export type Shown = AppAccount & { address?: string };
function Mailbox({ account, service }: { account: Shown; service: string }) {
  if (account.address)
    return (
      <p className="mailbox">
        <b>{account.address}</b>
        <small>
          {account.active
            ? `${service} gave Posse this address.`
            : "The address from the last sign-in."}
        </small>
      </p>
    );
  if (!account.active) return null;
  return (
    <p className="mailbox">
      <b>Address not confirmed here yet</b>
      <small>
        “{account.label}” is only the name it has in Posse. Check From on an
        email’s card before you send it.
      </small>
    </p>
  );
}
export async function appRequest(bot: string, op: string, data: object = {}) {
  const response = await fetch(
    "/integrations?conversation=" + encodeURIComponent(bot),
    {
      method: "POST",
      headers: {
        authorization: "Bearer " + sessionStorage.getItem("workspace"),
      },
      body: JSON.stringify({ action: "apps", op, ...data }),
    },
  );
  const result = await response.json().catch(() => ({}));
  if (!response.ok)
    throw Error(
      result.error ||
        "Could not confirm the request. Check the app before trying again.",
    );
  return result;
}
type Props = {
  initial: string;
  bots: Record<string, { name: string; generation?: number; auth?: string }>;
  selected: string;
  choose: (id: string) => void;
  close: () => void;
  direct: (name: string) => void;
};
export function ConnectedApps({
  initial,
  bots,
  selected,
  choose,
  close,
  direct,
}: Props) {
  const app = apps.find((item) => item.id === selected);
  const [state, set] = useState<AppState>();
  const [choices, offer] = useState<{
    app: string;
    items: { remote: string; label: string }[];
  }>();
  const [key, changeKey] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [label, rename] = useState("");
  const [busy, wait] = useState(false);
  const [issue, fail] = useState("");
  // Where to sign in, for when the browser didn't open by itself.
  const [page, show] = useState<{ id: string; url: string; opened: boolean }>();
  // The account somebody just asked Composio about.
  const [checked, checkedOne] = useState("");
  const [confirm, ask] = useState("");
  useEscape(!!confirm, () => ask(""));
  const [bot, pick] = useState(initial);
  const [search, look] = useState("");
  async function run(op: string, data: object = {}, owner = initial) {
    wait(true);
    setSavingKey(op === "key");
    fail("");
    ask("");
    checkedOne("");
    try {
      const result = await appRequest(owner, op, data);
      set(result);
      checkedOne(result.checked ?? "");
      offer(
        op === "available"
          ? { app: selected, items: result.choices }
          : undefined,
      );
      if (result.link) {
        show(result.link);
        rename("");
      }
    } catch (e) {
      fail((e as Error).message);
      // Whether the sign-in is still going is for the controller to say.
      if (op === "pollLogin")
        set(await appRequest(owner, "state").catch(() => undefined));
    } finally {
      wait(false);
      if (op === "key") {
        setSavingKey(false);
        changeKey("");
      }
    }
  }
  useEffect(() => {
    void run("state");
  }, []);
  const login = state?.login;
  useEffect(() => {
    if (!login || busy || login.organizations) return;
    const timer = window.setTimeout(
      () => void run("pollLogin", { attempt: login.attempt }),
      5000,
    );
    return () => clearTimeout(timer);
  }, [login, busy]);
  // The controller finishes a browser sign-in by itself. Follow along here.
  const signing = !!state?.accounts.some((a) => a.signing);
  useEffect(() => {
    if (!signing || busy) return;
    let stop = false;
    const timer = window.setInterval(() => {
      appRequest(initial, "state").then(
        (next) => {
          if (!stop) set(next);
        },
        () => {},
      );
    }, 1500);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [signing, busy, initial]);
  const accounts = state?.accounts.filter((a) => a.app === selected) ?? [];
  const name = app?.name ?? "Connected apps";
  const entry = app && entryOf(app);
  // These services have their own quick sign-in. The others need a project or token.
  const quick = !!entry?.account && !entry.account.method;
  const writes = !!app?.actions.some((t) => t.write);
  const mail = !!app?.actions.some((t) => t.draft);
  const count = (id: string) =>
    state?.accounts.filter((a) => a.active && a.app === id).length ?? 0;
  const ready = state?.accounts.filter((a) => a.active).length ?? 0;
  const lapsed = (id: string) =>
    !!state?.accounts.some((a) => a.app === id && troubled(a));
  // Rules live in their own list, and only this one fact is shown elsewhere.
  const refresh = () =>
    void appRequest(initial, "state").then(set, () => undefined);
  // The rules below are read anew after a change up here.
  const [turned, turn] = useState(0);
  async function allow(owner: string) {
    wait(true);
    fail("");
    try {
      await appRequest(owner, "mailRule", { do: "drafting", on: true });
      turn((n) => n + 1);
      set(await appRequest(initial, "state"));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  const undrafted = (state?.undrafted ?? []).filter((k) => bots[k]);
  // The bots an account is shared with, in words.
  const holders = (account: string) => {
    const names = (state?.grants ?? [])
      .filter((g) => g.account === account && bots[g.conversation])
      .map((g) => bots[g.conversation].name);
    return names.length > 2
      ? `each of ${names.length} bots`
      : names.length > 1
        ? "each bot, " + names.join(" and ") + ","
        : names[0];
  };
  const found = apps.filter((item) =>
    [item.name, item.words, entryOf(item)?.words, shelfOf(item)]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const rows = [
    ["Needs you", found.filter((item) => lapsed(item.id))] as const,
    [
      "Connected",
      found.filter((item) => count(item.id) && !lapsed(item.id)),
    ] as const,
    ...shelves.map(
      (shelf) =>
        [
          shelf,
          found.filter(
            (item) =>
              !count(item.id) && !lapsed(item.id) && shelfOf(item) === shelf,
          ),
        ] as const,
    ),
  ].filter(([, list]) => list.length);
  const terms = (
    <Facts
      title="Data and cost"
      rows={[
        [
          "Composio",
          "Handles sign-in and receives what each action sends and gets back. It may retain that.",
        ],
        ["Your bot", "Results can go to its model and chat."],
        ["Cost", "Usage counts toward your Composio plan."],
      ]}
    />
  );
  return (
    <div className="app-panel">
      <button disabled={busy} className="return" onClick={close}>
        <ArrowLeft />
        All integrations
      </button>
      <h3 className="connector-heading">
        <Mark name={app?.name ?? "Composio"} />
        {name}
      </h3>
      {app && (
        <p>
          <b>Reads:</b> {listing(app, false)}
          <br />
          <b>Changes:</b>{" "}
          {writes ? listing(app, true) : "None. Posse only reads here."}
          {app.cannot && (
            <>
              <br />
              <b>Not here:</b> Posse can’t {app.cannot}.
            </>
          )}
        </p>
      )}
      {/* Also without a mailbox, so there is always a way back. */}
      {mail && undrafted.length > 0 && (
        <fieldset className="grant-picker">
          <legend>Email drafts are off</legend>
          <small>
            These bots can’t make email cards, in any mailbox. With drafts on,
            every email still waits for you to press Send.
          </small>
          {undrafted.map((k) => (
            <button key={k} disabled={busy} onClick={() => void allow(k)}>
              Turn on for {bots[k].name}
            </button>
          ))}
        </fieldset>
      )}
      {quick && !accounts.length && (
        <fieldset className="grant-picker">
          <legend>Only need to read?</legend>
          <small>
            Sign in to {name} directly. You don’t need Composio for this.
          </small>
          <button disabled={busy} onClick={() => direct(name)}>
            Connect read only
          </button>
        </fieldset>
      )}
      {/* Before anything is connected this comes first, later it is below. */}
      {!accounts.some((a) => a.active) && terms}
      {issue && <small role="alert">{issue}</small>}
      {state && !state.durable && (
        <small>
          Without the Mac keychain, connections last only until Posse closes.
        </small>
      )}
      {!state && !busy && (
        <button onClick={() => void run("state")}>Retry</button>
      )}
      {state && (!state.configured || state.expired) && (
        <fieldset className="grant-picker">
          <legend>
            {state.expired
              ? "Composio needs a new sign-in"
              : "Connect your Composio account"}
          </legend>
          {state.expired && (
            <small role="alert">
              Composio no longer accepts the{" "}
              {state.personal ? "sign-in" : "project key"} Posse has, so no
              connected app works. Use the same{" "}
              {state.personal ? "Composio account" : "project"} again. Your
              accounts, and what each bot may do, stay as they are.
            </small>
          )}
          {login ? (
            <>
              {login.organizations ? (
                <>
                  <small>
                    Choose where to use Composio For You. This organization’s
                    plan applies.
                  </small>
                  {login.organizations.map((o) => (
                    <button
                      key={o.id}
                      disabled={busy}
                      onClick={() =>
                        void run("pollLogin", {
                          attempt: login.attempt,
                          org: o.id,
                        })
                      }
                    >
                      {o.name}
                      {/* Only tells two with the same name apart. */}
                      {login.organizations!.some(
                        (x) => x !== o && x.name === o.name,
                      ) && " · " + o.id}
                    </button>
                  ))}
                </>
              ) : (
                <>
                  <small role="status">
                    Approve only if your browser shows this code. Posse will
                    finish automatically.
                  </small>
                  <strong>{login.code}</strong>
                  <details>
                    <summary>Browser didn’t open?</summary>
                    <label>
                      Copy this address into your browser
                      <input
                        readOnly
                        onFocus={(e) => e.target.select()}
                        value={login.url}
                      />
                    </label>
                  </details>
                </>
              )}
              <button
                disabled={busy}
                onClick={() =>
                  void run("cancelLogin", { attempt: login.attempt })
                }
              >
                Cancel sign-in
              </button>
            </>
          ) : (
            <>
              {/* A project key is renewed with a key, and an account with a
                  sign-in. Anything else is another place. */}
              {(!state.expired || state.personal) && (
                <>
                  <Facts
                    rows={[
                      ["Account", "Your own Composio For You account."],
                      [
                        "Reach",
                        "Browser approval gives Posse a personal key that can reach all your Composio projects.",
                      ],
                      ["Where", "Only use this on your own device."],
                    ]}
                  />
                  <button
                    className="white"
                    disabled={busy}
                    onClick={() => void run("signin")}
                  >
                    Sign in with Composio
                  </button>
                </>
              )}
              {!(state.expired && state.personal) && (
                <details open={state.expired}>
                  <summary>
                    {state.expired
                      ? "Use a new key for this project"
                      : "Use a project key instead"}
                  </summary>
                  <div className="grant-picker">
                    <small>
                      For narrower access, create a Composio Platform project
                      key with only these permissions.
                    </small>
                    <Facts
                      rows={[
                        ["Connected accounts", "Read only"],
                        ["Session management", "Write only"],
                        ["Session tool execution", "Write only"],
                        ["Everything else", "Off"],
                      ]}
                    />
                    <button
                      onClick={() => void run("dashboard")}
                      disabled={busy}
                    >
                      Open Composio dashboard
                    </button>
                    <label>
                      Project key
                      <input
                        type="password"
                        autoComplete="off"
                        placeholder="ak_…"
                        disabled={savingKey}
                        value={key}
                        onChange={(e) => changeKey(e.target.value)}
                      />
                    </label>
                    <button
                      className="white"
                      disabled={busy || !key.trim()}
                      onClick={() => void run("key", { key: key.trim() })}
                    >
                      Check and save key
                    </button>
                  </div>
                </details>
              )}
            </>
          )}
        </fieldset>
      )}
      {state?.configured && (
        <small className="account-state">
          Composio ·{" "}
          {state.personal ? "For You · " + state.personal : "Project key"} ·{" "}
          {ready === 1 ? "1 account" : ready + " accounts"}
        </small>
      )}
      {!app && state && (
        <>
          <label className="search">
            <Search />
            <input
              placeholder="Find an app"
              value={search}
              onChange={(e) => look(e.target.value)}
            />
          </label>
          {rows.map(([shelf, list]) => (
            <div key={shelf} role="group" aria-label={shelf}>
              <h4>{shelf}</h4>
              {list.map((item) => (
                <button
                  className="app-row"
                  disabled={busy}
                  key={item.id}
                  onClick={() => choose(item.id)}
                >
                  <Mark name={item.name} />
                  {item.name}
                  <small>
                    {lapsed(item.id)
                      ? "Sign in again"
                      : count(item.id) > 1
                        ? count(item.id) + " accounts"
                        : count(item.id)
                          ? "1 account"
                          : ""}
                  </small>
                  <ChevronRight />
                </button>
              ))}
            </div>
          ))}
          {!rows.length && (
            <small>Nothing here matches “{search.trim()}”.</small>
          )}
          {state.configured &&
            (confirm === "forget" ? (
              <>
                <small>
                  This removes all Composio access from Posse, and the email
                  rules of each mailbox, also blocked people. Revoke upstream
                  connections and the key separately in Composio.
                </small>
                <button disabled={busy} onClick={() => void run("forget")}>
                  Disconnect Composio and remove all bot access
                </button>
                <button onClick={() => ask("")}>Cancel</button>
              </>
            ) : (
              <button disabled={busy} onClick={() => ask("forget")}>
                Disconnect or switch Composio account…
              </button>
            ))}
        </>
      )}
      {state?.configured && app && (
        <>
          {accounts.map((account) => {
            const id = account.id;
            const grant = state.grants.find(
              (g) => g.account === id && g.conversation === bot,
            );
            return (
              <fieldset key={id} className="grant-picker">
                <legend>
                  {account.label} ·{" "}
                  {account.active
                    ? account.signing
                      ? "Connected, new sign-in in your browser"
                      : troubled(account) || "Connected"
                    : account.signing
                      ? "Finish in your browser"
                      : account.lapsed
                        ? "Needs a new sign-in"
                        : "Sign-in not finished"}
                </legend>
                {mail && <Mailbox account={account} service={name} />}
                {account.signing ? (
                  <>
                    <small role="status">
                      Posse connects as soon as you’re done there. You can close
                      Marketplace meanwhile.
                    </small>
                    {page?.id === id && (
                      <details open={!page.opened} data-shown>
                        <summary>Browser didn’t open?</summary>
                        <label>
                          Copy this private address into your browser
                          <input
                            readOnly
                            value={page.url}
                            onFocus={(e) => e.target.select()}
                          />
                        </label>
                      </details>
                    )}
                  </>
                ) : (
                  <Standing account={account} app={app} keeps={holders(id)} />
                )}
                {account.active && (
                  <>
                    <label>
                      Bot
                      <select
                        value={bot}
                        onChange={(e) => {
                          ask("");
                          pick(e.target.value);
                        }}
                        disabled={busy}
                      >
                        {Object.entries(bots).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v.name} ·{" "}
                            {accessName(
                              app,
                              state.grants.find(
                                (g) => g.conversation === k && g.account === id,
                              )?.level ?? "off",
                            )}
                          </option>
                        ))}
                      </select>
                    </label>
                    {bots[bot] && (
                      <AppAccess
                        // A question about one bot never stays for another.
                        key={"access " + bot}
                        app={app}
                        account={account}
                        bot={bots[bot]}
                        grant={grant}
                        busy={busy}
                        undrafted={undrafted.includes(bot)}
                        allow={(level) =>
                          void run(
                            "access",
                            {
                              id,
                              level,
                              revision: grant?.revision,
                              generation: bots[bot].generation,
                            },
                            bot,
                          )
                        }
                      />
                    )}
                    {mail && bots[bot] && (
                      <details key={"rules " + bot}>
                        <summary>Email rules for {bots[bot].name}</summary>
                        <MailRulesPanel
                          key={turned}
                          ask={(op, data) => appRequest(bot, op, data)}
                          at={{ account: id }}
                          changed={refresh}
                        />
                      </details>
                    )}
                    {grant && (
                      <Manual
                        key={grant.revision}
                        grant={grant}
                        actions={app.actions}
                      />
                    )}
                  </>
                )}
                <div className="actions">
                  {(!account.active || account.denied) && (
                    <button
                      className={account.signing ? undefined : "white"}
                      disabled={busy}
                      onClick={() => void run("renew", { id })}
                    >
                      {account.signing
                        ? "Open a new sign-in page"
                        : account.lapsed || account.active
                          ? "Sign in again"
                          : account.stopped
                            ? "Start sign-in again"
                            : "Continue sign-in"}
                    </button>
                  )}
                  <button
                    disabled={busy}
                    onClick={() => void run("check", { id })}
                  >
                    Check connection
                  </button>
                  <button disabled={busy} onClick={() => ask(id)}>
                    Remove…
                  </button>
                </div>
                {checked === id && (
                  <small role="status">
                    {account.active
                      ? "Composio says this sign-in works. Whether " +
                        name +
                        " allows each action only shows when it is used."
                      : "This sign-in doesn’t work right now."}
                  </small>
                )}
                {confirm === id && (
                  <>
                    <small>
                      Remove this account for all bots.
                      {mail &&
                        " Its email rules go too, also blocked people."}{" "}
                      Revoke provider access separately in Composio.
                    </small>
                    <button
                      disabled={busy}
                      onClick={() => void run("remove", { id })}
                    >
                      Remove from Posse
                    </button>
                    <button onClick={() => ask("")}>Cancel</button>
                  </>
                )}
              </fieldset>
            );
          })}
          <fieldset className="grant-picker">
            <legend>
              {accounts.length ? "Add another account" : "Connect " + name}
            </legend>
            <Facts
              rows={[
                [
                  "Permissions",
                  "Review them in your browser." +
                    (app.note ? " " + app.note : ""),
                ],
                [
                  "Access",
                  mail
                    ? "Any bot can then show you an email to send. No bot can read your mail until you choose one."
                    : "No bots get access until you choose one.",
                ],
                [
                  "Models",
                  "ChatGPT and Claude plans can use these actions in regular chats. Other models can use results you run manually.",
                ],
              ]}
            />
            {state.personal && (
              <>
                <button
                  disabled={busy}
                  onClick={() => void run("available", { app: app.id })}
                >
                  Find existing {name} accounts
                </button>
                {choices?.app === app.id &&
                  (choices.items.length ? (
                    choices.items.map((c) => (
                      <button
                        key={c.remote}
                        disabled={busy}
                        onClick={() =>
                          void run("adopt", { app: app.id, remote: c.remote })
                        }
                      >
                        Use {c.label}
                        {choices.items.some(
                          (x) => x !== c && x.label === c.label,
                        ) && " · " + c.remote.slice(-6)}
                      </button>
                    ))
                  ) : (
                    <small>
                      No other active private accounts found in For You.
                    </small>
                  ))}
              </>
            )}
            <label>
              Account name{!accounts.length && " (optional)"}
              <input
                value={label}
                maxLength={32}
                placeholder="Work or Personal"
                disabled={busy}
                onChange={(e) => rename(e.target.value)}
              />
            </label>
            <button
              className="white"
              disabled={busy || (!!accounts.length && !label.trim())}
              onClick={() =>
                void run("link", { app: app.id, label: label.trim() })
              }
            >
              Connect {name}
            </button>
          </fieldset>
        </>
      )}
      {accounts.some((a) => a.active) && terms}
      {busy && <small role="status">Checking…</small>}
      {app && (
        <div className="actions">
          <button disabled={busy} onClick={() => choose("all")}>
            All connected apps
          </button>
          {entry && !(quick && !accounts.length) && (
            <button disabled={busy} onClick={() => direct(name)}>
              {quick
                ? "Connect read only without Composio"
                : "Advanced · Direct read-only setup"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
const days = new Set<string>(["day", "daystart", "midnight", "millis"]);
function Manual({ grant, actions }: { grant: Grant; actions: AppAction[] }) {
  const allowed = actions.filter((t) => grant.level !== "read" || !t.write);
  const [slug, select] = useState(allowed[0].slug);
  const [args, fill] = useState<Record<string, string>>({});
  const [result, display] = useState("");
  const [busy, wait] = useState(false);
  const [review, ask] = useState(false);
  useEscape(review, () => ask(false));
  const action = actions.find((t) => t.slug === slug)!;
  async function run() {
    wait(true);
    ask(false);
    display("");
    try {
      const data = await appRequest(grant.conversation, "manual", {
        id: grant.account,
        revision: grant.revision,
        slug,
        args,
        confirmed: review,
      });
      display(data.output);
      if (action.write) fill({});
    } catch (e) {
      display((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <details>
      <summary>Run an action manually</summary>
      <select
        aria-label="Action"
        value={slug}
        disabled={busy || review}
        onChange={(e) => {
          select(e.target.value);
          fill({});
          display("");
        }}
      >
        {allowed.map((t) => (
          <option key={t.slug} value={t.slug}>
            {t.title}
          </option>
        ))}
      </select>
      {Object.keys(action.fields).map((k) => {
        const { label, optional, choices, as } = field(action, k);
        const box = {
          disabled: busy || review,
          value: args[k] ?? "",
          onChange: (e: { target: { value: string } }) =>
            fill({ ...args, [k]: e.target.value }),
        };
        return (
          <label key={k}>
            {label}
            {optional && " (optional)"}
            {choices ? (
              <select {...box}>
                <option value="">{optional ? "Not set" : "Choose…"}</option>
                {choices.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            ) : as && days.has(as) ? (
              <input type="date" {...box} />
            ) : as === "number" || as === "email" ? (
              <input
                inputMode={as === "email" ? "email" : "decimal"}
                {...box}
              />
            ) : (
              <textarea {...box} />
            )}
          </label>
        );
      })}
      {review && (
        <>
          <small>Check all fields above before making this change.</small>
          <button onClick={() => ask(false)}>Cancel</button>
        </>
      )}
      <button
        disabled={
          busy ||
          Object.keys(action.fields).some(
            (k) => !field(action, k).optional && !args[k]?.trim(),
          )
        }
        onClick={() => (action.write && !review ? ask(true) : void run())}
      >
        {busy
          ? "Working…"
          : action.write && !review
            ? "Review change"
            : action.title}
      </button>
      {result && <pre role="status">{result}</pre>}
    </details>
  );
}
// Another bot is waiting. Its request is in its own chat.
export function ApprovalElsewhere({
  stale,
  name,
  title,
  open,
}: {
  stale: boolean;
  name: string;
  title: string;
  open: () => void;
}) {
  return (
    <section role="status" className="app-review elsewhere">
      <span>
        <strong>
          {stale ? "Reconnect to check this request." : name + " needs your OK"}
        </strong>
        <small>{title}</small>
      </span>
      <button className="white" onClick={open}>
        Open chat
      </button>
    </section>
  );
}
