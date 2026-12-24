import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, Search } from "lucide-react";
import { apps } from "../controller/app-catalog.ts";
import {
  field,
  levels,
  shelves,
  type App,
  type AppState,
  type Review,
  type Grant,
  type AppAction,
} from "../controller/app-actions.ts";
import { official } from "../controller/official.ts";
import { Mark } from "./connector-logos.tsx";
import "./connected-apps.css";

const entryOf = (app: App) => official.find((e) => e.name === app.name);
export const shelfOf = (app: App) => app.shelf ?? entryOf(app)!.group;
const listing = (app: App, write: boolean) =>
  app.actions
    .filter((t) => t.write === write)
    .map((t) => t.title)
    .join(" · ");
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
  bots: Record<string, { name: string; generation?: number }>;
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
  const [label, rename] = useState("");
  const [busy, wait] = useState(false);
  const [issue, fail] = useState("");
  // Where to sign in, for when the browser didn't open by itself.
  const [page, show] = useState<{ id: string; url: string; opened: boolean }>();
  const [confirm, ask] = useState("");
  const [bot, pick] = useState(initial);
  const [search, look] = useState("");
  async function run(op: string, data: object = {}, owner = initial) {
    wait(true);
    fail("");
    ask("");
    try {
      const result = await appRequest(owner, op, data);
      set(result);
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
      changeKey("");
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
  const count = (id: string) =>
    state?.accounts.filter((a) => a.active && a.app === id).length ?? 0;
  const ready = state?.accounts.filter((a) => a.active).length ?? 0;
  const lapsed = (id: string) =>
    !!state?.accounts.some((a) => a.lapsed && a.app === id);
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
    ["Needs a new sign-in", found.filter((item) => lapsed(item.id))] as const,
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
        </p>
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
      <small>
        Composio handles sign-in and receives action inputs and results. It may
        retain them. Usage counts toward your Composio plan. Results can go to
        your bot’s model and chat.
      </small>
      {issue && <small role="alert">{issue}</small>}
      {state && !state.durable && (
        <small>
          Without the Mac keychain, connections last only until Posse closes.
        </small>
      )}
      {!state && !busy && (
        <button onClick={() => void run("state")}>Retry</button>
      )}
      {state && !state.configured && (
        <fieldset className="grant-picker">
          <legend>Connect your Composio account</legend>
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
                      {o.name} · {o.id}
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
              <small>
                Use your own Composio For You account. Browser approval gives
                Posse a personal key that can reach all your Composio projects.
                Only use this on your own device.
              </small>
              <button
                className="white"
                disabled={busy}
                onClick={() => void run("signin")}
              >
                Sign in with Composio
              </button>
              <details>
                <summary>Use a project key instead</summary>
                <div className="grant-picker">
                  <small>
                    For narrower access, create a Composio Platform project key.
                    Give Connected accounts read only, Session management write
                    only and Session tool execution write only. Leave other
                    permissions off.
                  </small>
                  <button onClick={() => void run("dashboard")} disabled={busy}>
                    Open Composio dashboard
                  </button>
                  <label>
                    Project key
                    <input
                      type="password"
                      autoComplete="off"
                      placeholder="ak_…"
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
                  This removes all Composio access from Posse. Revoke upstream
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
                    ? "Connected"
                    : account.signing
                      ? "Finish in your browser"
                      : account.lapsed
                        ? "Needs a new sign-in"
                        : "Sign-in not finished"}
                </legend>
                {!account.active &&
                  (account.signing ? (
                    <>
                      <small role="status">
                        Posse connects as soon as you’re done there. You can
                        close Marketplace meanwhile.
                      </small>
                      {page?.id === id && (
                        <details open={!page.opened}>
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
                    <small>
                      {account.lapsed
                        ? `${name} ended this sign-in. Use the same account again${
                            holders(id)
                              ? " and " + holders(id) + " keeps its access."
                              : "."
                          }`
                        : "Nothing is connected yet. Start again when you’re ready."}
                    </small>
                  ))}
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
                            {
                              levels[
                                state.grants.find(
                                  (g) =>
                                    g.conversation === k && g.account === id,
                                )?.level ?? "off"
                              ]
                            }
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Access for {bots[bot]?.name}
                      <select
                        disabled={busy || bots[bot]?.generation === undefined}
                        value={grant?.level ?? "off"}
                        onChange={(e) => {
                          const level = e.target.value;
                          if (level === "full") ask(id + "full");
                          else
                            void run(
                              "access",
                              {
                                id,
                                level,
                                revision: grant?.revision,
                                generation: bots[bot].generation,
                              },
                              bot,
                            );
                        }}
                      >
                        {Object.entries(levels)
                          .filter(
                            ([k]) => writes || k === "off" || k === "read",
                          )
                          .map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                      </select>
                    </label>
                    {confirm === id + "full" && (
                      <>
                        <small>
                          Allow {bots[bot].name} to perform all listed actions
                          on {account.label} without asking, including external
                          changes? If a change seems to come from something it
                          read, and not from you, Posse still asks.
                        </small>
                        <button
                          disabled={busy}
                          onClick={() =>
                            void run(
                              "access",
                              {
                                id,
                                level: "full",
                                revision: grant?.revision,
                                generation: bots[bot].generation,
                              },
                              bot,
                            )
                          }
                        >
                          Allow without asking
                        </button>
                        <button onClick={() => ask("")}>Cancel</button>
                      </>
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
                  {!account.active && (
                    <button
                      className={account.signing ? undefined : "white"}
                      disabled={busy}
                      onClick={() => void run("renew", { id })}
                    >
                      {account.signing
                        ? "Open a new sign-in page"
                        : account.lapsed
                          ? "Sign in again"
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
                {confirm === id && (
                  <>
                    <small>
                      Remove this account for all bots. Revoke provider access
                      separately in Composio.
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
            <small>
              Review the permissions in your browser.{" "}
              {app.note && app.note + " "}No bots get access until you choose
              one. ChatGPT and Claude plans can use these actions in regular
              chats. Other models can use results you run manually.
            </small>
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
                        Use {c.label} · {c.remote.slice(-6)}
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
              Account name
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
              disabled={busy || !label.trim()}
              onClick={() =>
                void run("link", { app: app.id, label: label.trim() })
              }
            >
              Connect {name}
            </button>
          </fieldset>
        </>
      )}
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
  name,
  title,
  open,
}: {
  name: string;
  title: string;
  open: () => void;
}) {
  return (
    <section role="status" className="app-review elsewhere">
      <span>
        <strong>{name} needs your OK</strong>
        <small>{title}</small>
      </span>
      <button className="white" onClick={open}>
        Open chat
      </button>
    </section>
  );
}
export function AppApproval({ bot }: { bot: string }) {
  const [review, set] = useState<Review>();
  const [deciding, wait] = useState(false);
  const [issue, fail] = useState("");
  // A check already under way when you answer must not bring the card back.
  const answered = useRef<string>(undefined);
  useEffect(() => {
    let stopped = false;
    let timer: number;
    async function poll() {
      try {
        const data = await appRequest(bot, "review");
        if (!stopped)
          set(data.review?.id === answered.current ? undefined : data.review);
      } catch {}
      if (!stopped) timer = window.setTimeout(poll, 1250);
    }
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [bot]);
  if (!review) return null;
  async function decide(allow: boolean) {
    wait(true);
    try {
      await appRequest(bot, "decide", { id: review!.id, allow });
      answered.current = review!.id;
      set(undefined);
      fail("");
    } catch {
      fail(
        allow
          ? "This request ended before your answer arrived. Nothing was approved here."
          : "This request already ended.",
      );
    } finally {
      wait(false);
    }
  }
  return (
    <section
      role="region"
      aria-label="Approve change"
      className="app-review here"
    >
      <strong>
        {review.title} · {review.service}
      </strong>
      <small>Via Composio · Review this one change</small>
      {review.why && <small>{review.why}</small>}
      {review.fields.map(([label, value]) => (
        <div key={label}>
          {/* Hints for the model, such as the format, mean nothing here. */}
          <small>{label.replace(/ \([^)]*\)$/, "")}</small>
          <pre>{value}</pre>
        </div>
      ))}
      {issue && <small role="alert">{issue}</small>}
      <div className="actions">
        <button disabled={deciding} onClick={() => void decide(false)}>
          Decline
        </button>
        <button
          disabled={deciding}
          className="white"
          onClick={() => void decide(true)}
        >
          Approve once
        </button>
      </div>
    </section>
  );
}
