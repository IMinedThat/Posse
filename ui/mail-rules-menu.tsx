import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Ban, Check, ChevronDown, Settings2 } from "lucide-react";
import { isAddress, isSelf, onlyAddress } from "../controller/app-actions.ts";
import { canonical, statusOf } from "../controller/mail-permissions.ts";
import type { Step } from "../controller/steps.ts";
import { appRequest } from "./connected-apps.tsx";
import { useMailRules } from "./mail-rules-panel.tsx";
import "./mail-rules-menu.css";

// More than these would push the rest of the menu away.
const most = 4;
// The small arrow beside Send. It says what always holds, that an email waits
// for the person, and holds the rules that can only say no. Nothing in here
// sends, and the email on the card stays as it is.
export function MailRulesMenu({
  bot,
  step,
  recipients,
  disabled,
  manage,
}: {
  bot: string;
  step: Step;
  // Whoever is in To, Cc and Bcc right now, as it is typed.
  recipients: readonly string[];
  disabled: boolean;
  // Goes to Settings, under Permissions, with everyone who is on this email.
  manage: (people: string[]) => void;
}) {
  const id = useId();
  const [open, show] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const { view, issue, busy, load, change } = useMailRules(
    (op, data) => appRequest(bot, op, data),
    { id: step.ask! },
    open,
  );
  useEffect(() => {
    if (disabled) show(false);
  }, [disabled]);
  // Another email on the same spot starts closed.
  useEffect(() => show(false), [step.ask]);
  const close = (back = true) => {
    show(false);
    if (back) button.current?.focus({ preventScroll: true });
  };
  const items = () => [
    // Also include the retry button beside the menu after a failed lookup.
    ...(box.current?.querySelectorAll<HTMLElement>("button") ?? []),
  ];
  // Beside the button, above it if there is no room below, and never outside.
  useLayoutEffect(() => {
    if (!open) return;
    const node = box.current!;
    if (!node.matches(":popover-open")) node.showPopover();
    // A validation message can scroll the chat just as the menu opens.
    const place = () => {
      if (!button.current) return;
      const rect = button.current.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = node;
      const below = rect.bottom + 6;
      node.style.left =
        Math.max(6, Math.min(rect.right - width, innerWidth - width - 6)) +
        "px";
      node.style.top =
        Math.max(
          6,
          below + height <= innerHeight - 6 ? below : rect.top - height - 6,
        ) + "px";
    };
    place();
    const follow = (event: Event) => {
      if (!node.contains(event.target as Node)) place();
    };
    document.addEventListener("scroll", follow, true);
    return () => document.removeEventListener("scroll", follow, true);
  }, [open, view, issue]);
  // The keyboard starts on what holds now, as soon as that is known.
  const known = !!view;
  useLayoutEffect(() => {
    if (!open || !box.current) return;
    const at = document.activeElement;
    if (at !== box.current && at !== button.current) return;
    (known
      ? (items().find((one) => one.ariaChecked === "true") ?? items()[0])
      : box.current
    )?.focus({ preventScroll: true });
  }, [open, known]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      const path = e.composedPath();
      if (!path.includes(box.current!) && !path.includes(button.current!))
        show(false);
    };
    const away = () => show(false);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    window.addEventListener("blur", away);
    window.addEventListener("resize", away);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      window.removeEventListener("blur", away);
      window.removeEventListener("resize", away);
    };
  }, [open]);
  const own = view?.mailbox?.address;
  // Half an address can't be trusted yet.
  const people = [
    ...new Set(
      recipients.flatMap((one) => {
        const address = isSelf(one) ? own : onlyAddress(one);
        return address && isAddress(address) ? [canonical(address)] : [];
      }),
    ),
  ];
  const mailbox = view?.mailbox;
  const rules = mailbox?.rules ?? [];
  const root = button.current?.closest("[data-live]") ?? document.body;
  // The keyboard goes back to the arrow first, so it returns there later.
  const settings = () => {
    close();
    manage(people);
  };
  const pick = (drafting: boolean) => {
    if (view && view.drafting !== drafting)
      void change("drafting", { on: drafting });
  };
  const menu = open && (
    <div
      ref={box}
      className="bot-menu mail-rules-menu"
      popover="manual"
      tabIndex={-1}
      onKeyDown={(e) => {
        const all = items();
        const now = all.indexOf(document.activeElement as HTMLElement);
        if (e.key === "Escape" || e.key === "Tab") close();
        else if (e.key === "ArrowDown") all[(now + 1) % all.length]?.focus();
        else if (e.key === "ArrowUp") all.at(now < 1 ? -1 : now - 1)?.focus();
        else if (e.key === "Home") all[0]?.focus();
        else if (e.key === "End") all.at(-1)?.focus();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div role="menu" aria-label="Email rules" aria-busy={busy || !view}>
        {view && (
          <>
            <div role="group" aria-label={"Emails from " + view.name}>
              <button
                type="button"
                role="menuitemradio"
                tabIndex={-1}
                aria-checked={view.drafting}
                aria-describedby={id + "always"}
                onClick={() => pick(true)}
              >
                <Check aria-hidden />
                <span>
                  Needs approval
                  <small id={id + "always"}>
                    Every email waits for you to press Send.
                  </small>
                </span>
              </button>
              <button
                type="button"
                role="menuitemradio"
                tabIndex={-1}
                aria-checked={!view.drafting}
                aria-describedby={id + "off"}
                onClick={() => pick(false)}
              >
                <Check aria-hidden />
                <span>
                  Disable drafting for {view.name}
                  <small id={id + "off"}>
                    No new email cards, in any mailbox. You can still send this
                    one.
                  </small>
                </span>
              </button>
            </div>
            <div role="group" aria-label="People on this email">
              {people.slice(0, most).map((address) => {
                const status = statusOf(rules, address);
                if (status === "blocked")
                  return (
                    <button
                      key={address}
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      onClick={settings}
                    >
                      <Ban aria-hidden />
                      <span>
                        {address} is blocked
                        <small>
                          This email can’t go out until you change that.
                        </small>
                      </span>
                    </button>
                  );
                return (
                  mailbox && (
                    <button
                      key={address}
                      type="button"
                      role="menuitemcheckbox"
                      tabIndex={-1}
                      aria-checked={status === "trusted"}
                      onClick={() =>
                        void (status
                          ? change("remove", {
                              rule: rules.find((r) => r.address === address)!
                                .id,
                            })
                          : change("add", { kind: "trusted", address }))
                      }
                    >
                      <Check aria-hidden />
                      <span>
                        Trust {address}
                        {mailbox.only && !status && (
                          <small>Only trusted people can get this email.</small>
                        )}
                      </span>
                    </button>
                  )
                );
              })}
            </div>
          </>
        )}
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          aria-haspopup="dialog"
          onClick={settings}
        >
          <Settings2 aria-hidden />
          <span>
            Manage rules…
            {people.length > most && (
              <small>{people.length - most} more on this email</small>
            )}
          </span>
        </button>
      </div>
      {view ? (
        <small className="mail-rules-note">
          {mailbox
            ? (mailbox.only
                ? `Only trusted people can get email from ${view.name} in ${mailbox.address ?? mailbox.service}.`
                : `Trust changes nothing until you limit ${view.name} to trusted people in Manage rules.`) +
              " You still press Send each time."
            : "Trusted people are kept for each mailbox. Connect one first."}
        </small>
      ) : (
        !issue && (
          <small className="mail-rules-note" role="status">
            Checking…
          </small>
        )
      )}
      {issue && (
        <small className="mail-rules-note" role="alert">
          {issue}
        </small>
      )}
      {issue && !view && (
        <button
          type="button"
          tabIndex={-1}
          onClick={() => {
            box.current?.focus({ preventScroll: true });
            void load();
          }}
        >
          Try again
        </button>
      )}
    </div>
  );
  return (
    <>
      <button
        ref={button}
        type="button"
        className="mail-rules-open"
        aria-label="Email rules"
        title="Email rules"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled || !step.ask}
        onClick={() => show(!open)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          show(true);
        }}
      >
        <ChevronDown aria-hidden />
      </button>
      {menu && createPortal(menu, root)}
    </>
  );
}
