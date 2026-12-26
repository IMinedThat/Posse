import { useEffect, useRef, useState } from "react";
import { apps } from "../controller/app-catalog.ts";
import { named, type AppState } from "../controller/app-actions.ts";
import {
  destination,
  modes,
  parts,
  type PolicyView,
  type Effect,
  type Result,
} from "../controller/permission-rules.ts";
import { appRequest } from "./connected-apps.tsx";
import { problemOf } from "./mail-rules-panel.tsx";
import { VaultAccess } from "./vault-access.tsx";

const effects = { ask: "Ask first", never: "Never ask", block: "Block" };
const results: Record<Result, string> = {
  allowed: "Approved",
  unasked: "Without a prompt",
  declined: "Declined",
  late: "Timed out",
  over: "Cancelled",
  blocked: "Blocked",
  setting: "Setting changed",
};
const date = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

export function PermissionReview({
  bot,
  state,
  revoked,
}: {
  bot: string;
  state: AppState;
  revoked: () => void;
}) {
  const [view, set] = useState<PolicyView>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [confirm, check] = useState(false);
  const [account, pick] = useState("");
  const [subject, choose] = useState("");
  const [effect, apply] = useState<Effect>("ask");
  const [value, type] = useState("");
  const [hours, last] = useState(24);
  // Reads the vault's part anew.
  const [vault, again] = useState(0);
  const seq = useRef(0);
  async function request(change?: Record<string, unknown>, before?: string) {
    const mine = ++seq.current;
    wait(true);
    fail("");
    try {
      const next: PolicyView = await appRequest(
        bot,
        change ? "policyChange" : "state",
        change ?? { policy: true, before },
      );
      if (mine !== seq.current) return;
      if (!Array.isArray(next.rules))
        throw Error("Reopen Posse to load review settings.");
      set((old) =>
        before && old ? { ...next, log: [...old.log, ...next.log] } : next,
      );
      if (change?.do === "revoke") {
        check(false);
        again((n) => n + 1);
        revoked();
      }
      if (change?.do === "add") {
        choose("");
        type("");
        apply("ask");
      }
    } catch (e) {
      if (mine === seq.current) fail(problemOf(e));
    } finally {
      if (mine === seq.current) wait(false);
    }
  }
  useEffect(() => {
    void request();
    const refresh = () => void request();
    window.addEventListener("focus", refresh);
    return () => {
      ++seq.current;
      window.removeEventListener("focus", refresh);
    };
  }, [state]);
  const accounts = state.accounts.filter((a) => a.active);
  const label = (id: string) => {
    const a = state.accounts.find((a) => a.id === id);
    return a
      ? apps.find((t) => t.id === a.app)?.name + " · " + a.label
      : "Disconnected account";
  };
  const actions = (id: string) =>
    apps
      .find((t) => t.id === accounts.find((a) => a.id === id)?.app)
      ?.actions.filter((a) => !a.draft) ?? [];
  const action = actions(account).find((a) => a.slug === subject);
  const box = action && destination(action);
  const grant = state.grants.find(
    (g) => g.conversation === bot && g.account === account,
  );
  const rules = view?.rules.filter((r) => !!r.account) ?? [];
  const exception =
    box &&
    grant?.level === "ask" &&
    view?.mode === "usual" &&
    !rules.some((r) => r.account === account && r.subject === "*");
  useEffect(() => {
    if (!exception && effect === "never") {
      apply("ask");
      type("");
    }
  }, [effect, exception]);
  useEffect(() => {
    const next = Math.min(
      ...(view?.rules ?? []).flatMap((r) =>
        r.expires ? [Date.parse(r.expires)] : [],
      ),
    );
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(
      () => {
        set(
          (current) =>
            current && {
              ...current,
              rules: current.rules.filter(
                (r) => !r.expires || Date.parse(r.expires) > Date.now(),
              ),
            },
        );
      },
      Math.min(2147483647, Math.max(0, next - Date.now() + 1)),
    );
    return () => window.clearTimeout(timer);
  }, [view]);
  const issue = error && (
    <div className="permission-lapsed">
      <small role="alert">{error}</small>
      <button type="button" disabled={busy} onClick={() => void request()}>
        Reload rules
      </button>
    </div>
  );
  if (!view) return issue || <small role="status">Loading permissions…</small>;
  return (
    <div className="permission-review">
      <h4>Review mode</h4>
      <div className="preference-group">
        <label className="setting-row">
          Before using apps
          <select
            aria-label="Review mode"
            disabled={busy}
            value={view.mode}
            onChange={(e) =>
              void request({ do: "mode", mode: e.target.value, was: view.mode })
            }
          >
            {Object.entries(modes).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <small>
        {view.mode === "usual"
          ? "Account access sets the starting point. Rules below apply to this bot’s actions."
          : "Even full access requires review for " +
            (view.mode === "changes"
              ? "changes."
              : "reads and changes, including Marketplace tools.") +
            " Never ask rules are paused."}{" "}
        Blocks always win. Actions you run yourself are separate.
      </small>
      {issue}
      <h4>App rules</h4>
      {rules.length > 0 && (
        <div className="preference-group">
          {rules.map((r) => {
            const a = actions(r.account!).find((t) => t.slug === r.subject);
            const paused =
              r.effect === "never" &&
              (view.mode !== "usual" ||
                rules.some(
                  (t) => t.account === r.account && t.subject === "*",
                ));
            return (
              <div className="permission-line" key={r.id}>
                <div>
                  <strong>
                    {effects[r.effect]}
                    {paused ? " · Paused" : ""}
                  </strong>{" "}
                  ·{" "}
                  {a?.title ?? (r.subject === "*" ? "All actions" : r.subject)}
                  <small>
                    {label(r.account!)}
                    {r.box && a && " · " + named(a, r.box) + " " + r.value}
                    {r.expires && " · Until " + date(r.expires)}
                  </small>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={
                    "Remove " +
                    effects[r.effect] +
                    " for " +
                    (a?.title ?? "all actions") +
                    " in " +
                    label(r.account!) +
                    (r.value ? " " + r.value : "")
                  }
                  onClick={() => void request({ do: "remove", rule: r.id })}
                >
                  Remove
                </button>
              </div>
            );
          })}
        </div>
      )}
      {accounts.length ? (
        <details>
          <summary>Add an app rule</summary>
          <div className="permission-editor">
            <label>
              Account
              <select
                value={account}
                onChange={(e) => {
                  pick(e.target.value);
                  choose("");
                  apply("ask");
                  type("");
                }}
              >
                <option value="" disabled>
                  Choose an account
                </option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {label(a.id)}
                  </option>
                ))}
              </select>
            </label>
            {accounts.some((a) => a.id === account) && (
              <label>
                Action
                <select
                  value={subject}
                  onChange={(e) => {
                    choose(e.target.value);
                    apply("ask");
                    type("");
                  }}
                >
                  <option disabled value="">
                    Choose an action
                  </option>
                  <option value="*">All actions</option>
                  {actions(account).map((a) => (
                    <option key={a.slug} value={a.slug}>
                      {a.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {(subject === "*" || action) && (
              <>
                <label>
                  Rule
                  <select
                    value={effect}
                    onChange={(e) => apply(e.target.value as Effect)}
                  >
                    <option value="ask">Ask first</option>
                    {action && <option value="block">Block</option>}
                    {exception && <option value="never">Never ask</option>}
                  </select>
                </label>
                {effect === "never" && action && exception && (
                  <>
                    <label>
                      {named(action, box!)}
                      <input
                        value={value}
                        maxLength={200}
                        autoComplete="off"
                        onChange={(e) => type(e.target.value)}
                      />
                    </label>
                    <label>
                      Duration
                      <select
                        value={hours}
                        onChange={(e) => last(Number(e.target.value))}
                      >
                        {[
                          [1, "1 hour"],
                          [24, "1 day"],
                          [168, "7 days"],
                          [720, "30 days"],
                        ].map(([n, name]) => (
                          <option key={n} value={n}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <small>
                      Only this exact ID qualifies. Changing account access ends
                      the exception. Posse still asks if the idea may come from
                      something the bot read.
                    </small>
                  </>
                )}
                <button
                  type="button"
                  disabled={
                    busy ||
                    (effect === "never" && (!exception || !value.trim()))
                  }
                  onClick={() =>
                    void request({
                      do: "add",
                      account,
                      subject,
                      effect,
                      ...(effect === "never" && {
                        box,
                        value,
                        hours,
                        revision: grant?.revision,
                      }),
                    })
                  }
                >
                  Add {effects[effect]} rule
                </button>
              </>
            )}
            <small>
              Never ask is available for creating tasks or folders in supported
              lists and folders. Choose “Ask before writes” for that account and
              follow each app’s access. Emails still require Send.
            </small>
          </div>
        </details>
      ) : (
        <small>Connect an app to add rules.</small>
      )}
      <h4>Files and tools</h4>
      <div className="preference-group">
        {Object.entries(parts).map(([id, part]) => {
          const selected =
            view.rules.find((r) => !r.account && r.subject === id)?.effect ??
            "usual";
          return (
            <div className="permission-line" key={id}>
              <div>
                {part.name}
                <small>
                  {part.about}
                  {id === "library" &&
                    view.mode === "everything" &&
                    selected !== "block" &&
                    " Review mode requires approval."}
                </small>
              </div>
              <select
                aria-label={part.name}
                disabled={busy}
                value={selected}
                onChange={(e) =>
                  void request({ do: "part", part: id, choice: e.target.value })
                }
              >
                {Object.entries(part.choices).map(([key, name]) => (
                  <option key={key} value={key}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
      </div>
      <h4>Vault</h4>
      <VaultAccess bot={bot} key={vault} />
      <small>
        Changes apply to new requests. They can’t recall work already sent or
        erase earlier replies.
      </small>
      <details>
        <summary>Permission history</summary>
        <small>
          Up to 500 recent decisions and settings. Approval doesn’t confirm that
          an action succeeded.
        </small>
        <button type="button" disabled={busy} onClick={() => void request()}>
          Refresh history
        </button>
        {!view.log.length && <small>No decisions recorded yet.</small>}
        <ol>
          {view.log.map((e) => (
            <li key={e.id}>
              <strong>{results[e.result]}</strong> · {e.title}
              <small>
                {e.service && e.service + " · "}
                <time dateTime={e.at}>{date(e.at)}</time>
              </small>
            </li>
          ))}
        </ol>
        {view.more && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void request(undefined, view.log.at(-1)?.id)}
          >
            Show older entries
          </button>
        )}
      </details>
      {confirm ? (
        <div className="permission-editor">
          <small>
            Remove this bot’s connected app access, Never ask rules, local
            script keys and access to entries in your vault? This also works
            while the vault is locked. Pending questions will close. Email
            drafts, mailbox rules, Marketplace tools and what was already shared
            in chats stay.
          </small>
          <div className="actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => void request({ do: "revoke" })}
            >
              Confirm revocation
            </button>
            <button type="button" disabled={busy} onClick={() => check(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" disabled={busy} onClick={() => check(true)}>
          Revoke apps, vault and local keys…
        </button>
      )}
    </div>
  );
}
