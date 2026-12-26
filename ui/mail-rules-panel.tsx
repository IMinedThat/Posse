import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  canonical,
  statusOf,
  type MailRule,
  type MailRulesView,
} from "../controller/mail-permissions.ts";
import { useEscape } from "./escape.ts";
import "./mail-rules-menu.css";

// Which rules to show: those for the mailbox of an email on its card, or for one
// that is picked in Settings or Marketplace. Without either it is only about
// drafts. Posse decides which mailbox an email has.
export type At =
  { id: string } | { account: string } | { id?: never; account?: never };
type Ask = (op: string, data: object) => Promise<MailRulesView>;
// This is what fetch throws when nobody answered at all.
export const problemOf = (e: unknown) =>
  e instanceof TypeError
    ? "Couldn’t reach Posse. Try again."
    : (e as Error).message;

// The rules and one way to change them, for the menu and the settings alike.
export function useMailRules(ask: Ask, at: At, open = true) {
  const [view, set] = useState<MailRulesView>();
  const [issue, fail] = useState("");
  const [busy, wait] = useState(false);
  // An answer for a card or bot that is no longer shown means nothing.
  const turn = useRef(0);
  const key = JSON.stringify(at);
  async function load() {
    const mine = ++turn.current;
    fail("");
    try {
      const next = await ask("mailRules", at);
      if (mine === turn.current) set(next);
    } catch (e) {
      if (mine === turn.current) fail(problemOf(e));
    }
  }
  useEffect(() => {
    if (open) void load();
    return () => {
      turn.current++;
      set(undefined);
      fail("");
      wait(false);
    };
  }, [key, open]);
  // True once Posse has saved it. Nothing here shows a rule before that.
  async function change(what: string, data: object) {
    if (busy) return false;
    const mine = ++turn.current;
    wait(true);
    fail("");
    try {
      const next = await ask("mailRule", {
        ...at,
        do: what,
        mailbox: view?.mailbox?.id,
        ...data,
      });
      if (mine === turn.current) set(next);
      return true;
    } catch (e) {
      const said = problemOf(e);
      // It may have changed somewhere else, so show how it is now.
      const next = await ask("mailRules", at).catch(() => undefined);
      if (mine === turn.current) {
        if (next) set(next);
        fail(said);
      }
      return false;
    } finally {
      if (mine === turn.current) wait(false);
    }
  }
  return { view, issue, busy, load, change };
}

const kinds = { trusted: "Trusted", blocked: "Blocked" } as const;
type Kind = MailRule["kind"];
function Kinds({
  value,
  choose,
}: {
  value: Kind;
  choose: (kind: Kind) => void;
}) {
  return (
    <select
      aria-label="Rule"
      value={value}
      onChange={(e) => choose(e.target.value as Kind)}
    >
      {Object.entries(kinds).map(([kind, name]) => (
        <option key={kind} value={kind}>
          {name}
        </option>
      ))}
    </select>
  );
}

// Everything the person decided about the emails of one bot in one mailbox. Its
// controls stay enabled while something is saved, or the keyboard would lose its
// place. A second press does nothing until then.
export function MailRulesPanel({
  ask,
  at,
  recipients = [],
  without = "Trusted and blocked people are kept for each mailbox. Connect one first.",
  changed,
}: {
  ask: Ask;
  at: At;
  // Whole addresses on the card this was opened from.
  recipients?: readonly string[];
  // What to say while there is no mailbox.
  without?: string;
  // After every try. One that failed can mean that the mailbox is gone.
  changed?: () => void;
}) {
  const id = useId();
  const { view, issue, busy, load, change } = useMailRules(ask, at);
  const [edited, edit] = useState<MailRule>();
  const [address, type] = useState("");
  const [kind, choose] = useState<Kind>("trusted");
  const list = useRef<HTMLDivElement>(null);
  const update = async (what: string, data: object) => {
    const done = await change(what, data);
    changed?.();
    return done;
  };
  const clear = () => {
    edit(undefined);
    type("");
    choose("trusted");
  };
  useEscape(!!edited, clear);
  if (!view)
    return (
      <div className="mail-rules">
        {issue ? (
          <>
            <small role="alert">{issue}</small>
            <button type="button" onClick={() => void load()}>
              Try again
            </button>
          </>
        ) : (
          <small role="status">Checking…</small>
        )}
      </div>
    );
  const { name, drafting, mailbox } = view;
  const rules = mailbox?.rules ?? [];
  const undecided = [...new Set(recipients.map(canonical))].filter(
    (one) => !statusOf(rules, one),
  );
  async function save(e: FormEvent) {
    e.preventDefault();
    const done = await update(edited ? "edit" : "add", {
      rule: edited?.id,
      kind,
      address: address.trim(),
    });
    if (done) clear();
  }
  // The button that was pressed is gone, and the keyboard stays in the list.
  const remove = async (rule: MailRule) => {
    if (await update("remove", { rule: rule.id })) {
      if (edited?.id === rule.id) clear();
      list.current?.focus({ preventScroll: true });
    }
  };
  return (
    <div className="mail-rules" aria-busy={busy}>
      <p>
        <b>Every email waits for you to press Send.</b> No rule here sends
        anything.
      </p>
      <label className="mail-rule-switch">
        <input
          type="checkbox"
          checked={drafting}
          aria-describedby={id + "drafting"}
          onChange={(e) => void update("drafting", { on: e.target.checked })}
        />
        Let {name} draft emails
      </label>
      <small id={id + "drafting"}>
        {drafting
          ? "This counts for every mailbox."
          : `${name} can’t make new email cards, in any mailbox. You can still send the ones that wait.`}
      </small>
      {!mailbox ? (
        <small>{without}</small>
      ) : (
        <>
          <h4>
            {name} in {mailbox.address ?? mailbox.service}
          </h4>
          <label className="mail-rule-switch">
            <input
              type="checkbox"
              checked={mailbox.only}
              aria-describedby={id + "only"}
              onChange={(e) => void update("only", { on: e.target.checked })}
            />
            Only trusted people
          </label>
          <small id={id + "only"}>
            {mailbox.only
              ? "An email can’t go out if anyone in To, Cc or Bcc isn’t trusted. " +
                (rules.some((r) => r.kind === "trusted")
                  ? ""
                  : `Nobody is trusted yet, so nothing from ${name} can go out here.`)
              : `Off, so ${name} can draft to anyone who isn’t blocked. Trusted people make no difference until you turn this on.`}
          </small>
          {mailbox.unseen && (mailbox.only || rules.length > 0) && (
            <small>
              This service doesn’t say who an answer goes to. While there are
              blocked people or this limit, answers can’t be sent from here.
            </small>
          )}
          {undecided.length > 0 && (
            <div role="group" aria-label="On this email">
              <h5>On this email</h5>
              {undecided.map((one) => (
                <div key={one} className="mail-rule">
                  <span>{one}</span>
                  {(["trusted", "blocked"] as const).map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      aria-label={
                        (kind === "trusted" ? "Trust " : "Block ") + one
                      }
                      onClick={() =>
                        void update("add", { kind, address: one }).then(
                          (done) => {
                            if (done)
                              list.current?.focus({ preventScroll: true });
                          },
                        )
                      }
                    >
                      {kind === "trusted" ? "Trust" : "Block"}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
          <div
            ref={list}
            tabIndex={-1}
            role="group"
            aria-label="Trusted and blocked people"
          >
            {rules.length ? (
              rules.map((rule) => (
                <div key={rule.id} className="mail-rule">
                  <span>
                    {rule.address}
                    <small data-kind={rule.kind}>{kinds[rule.kind]}</small>
                  </span>
                  <button
                    type="button"
                    aria-label={"Edit " + rule.address}
                    onClick={() => {
                      edit(rule);
                      type(rule.address);
                      choose(rule.kind);
                      document.getElementById(id + "address")?.focus();
                    }}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    aria-label={"Remove " + rule.address}
                    onClick={() => void remove(rule)}
                  >
                    Remove
                  </button>
                </div>
              ))
            ) : (
              <small>Nobody is trusted or blocked in this mailbox.</small>
            )}
          </div>
          <form onSubmit={(e) => void save(e)}>
            <label htmlFor={id + "address"}>
              {edited ? "Change " + edited.address : "Add one address"}
            </label>
            <div className="mail-rule-new">
              <input
                id={id + "address"}
                inputMode="email"
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                placeholder="name@example.com"
                value={address}
                readOnly={busy}
                onChange={(e) => type(e.target.value)}
              />
              <Kinds value={kind} choose={choose} />
              <button type="submit" disabled={!address.trim()}>
                {edited ? "Save" : "Add"}
              </button>
              {edited && (
                <button type="button" onClick={clear}>
                  Cancel
                </button>
              )}
            </div>
          </form>
          <small>
            Blocked means an email from {name} can’t go out from this mailbox if
            that person is in To, Cc or Bcc. A rule is about exactly this
            address, and doesn’t count for other bots or mailboxes.
          </small>
        </>
      )}
      {issue && <small role="alert">{issue}</small>}
    </div>
  );
}
