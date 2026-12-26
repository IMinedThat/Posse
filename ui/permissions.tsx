import { useEffect, useRef, useState, type ReactNode } from "react";
import { Mail } from "lucide-react";
import { apps } from "../controller/app-catalog.ts";
import type { AppAccount, AppState } from "../controller/app-actions.ts";
import type { MailRulesView } from "../controller/mail-permissions.ts";
import { keyAuth, onPlan } from "../controller/providers.ts";
import { PageRow } from "./bot-settings.tsx";
import type { Roster } from "./bots.tsx";
import { ClientAccess } from "./client-access.tsx";
import { AppAccess, appRequest, Facts } from "./connected-apps.tsx";
import { Mark } from "./connector-logos.tsx";
import { folded, useEscape } from "./escape.ts";
import { MailRulesPanel, problemOf } from "./mail-rules-panel.tsx";
import "./connected-apps.css";
import { PermissionReview } from "./permission-review.tsx";
import "./permissions.css";

// Where the dialog starts for someone who comes from an email.
export const atRules = ".permission-rules";
// What the page shows. It is kept outside, so a visit to Marketplace and back
// doesn't lose it.
export type Place = {
  bot: string;
  // The mailbox someone is looking at. Empty means they have to choose one.
  mailbox?: string;
  // The email on a card they came from, with everyone who is on it. Only Posse
  // knows which mailbox that email has, so it is asked first.
  email?: { id: string; bot: string; people: string[]; mailbox?: string };
};

const appOf = (a: AppAccount) => apps.find((app) => app.id === a.app);
const isMailbox = (a: AppAccount) =>
  (a.active || !!a.lapsed) && !!appOf(a)?.actions.some((t) => t.draft);
const service = (a: AppAccount) => appOf(a)?.name + " · " + a.label;
const title = (a: AppAccount & { address?: string }) => a.address ?? service(a);
const listed = (names: string[]) =>
  names.length > 3
    ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`
    : names.join(", ");

// Everything that differs from asking first, for one bot, in one place. It only
// reads. Each of these is changed further down, or in Marketplace.
function Exceptions({
  state,
  views,
  boxes,
  bot,
}: {
  state: AppState;
  // The rules of this bot in each mailbox, once they are known.
  views?: Map<string, MailRulesView>;
  boxes: AppAccount[];
  bot: Roster["bots"][number];
}) {
  // Only models on a plan use apps by themselves.
  const levelled = (level: string) =>
    onPlan(bot.auth)
      ? state.accounts.filter(
          (a) =>
            (a.active || a.lapsed) &&
            state.grants.some(
              (g) =>
                g.account === a.id &&
                g.conversation === bot.id &&
                g.level === level,
            ),
        )
      : [];
  const people = (kind: string, says: string) =>
    boxes.flatMap((box) => {
      const names = (views?.get(box.id)?.mailbox?.rules ?? [])
        .filter((r) => r.kind === kind)
        .map((r) => r.address);
      return names.length
        ? [`${listed(names)} in ${title(box)}${says && ". " + says}`]
        : [];
    });
  const rows: [string, string[]][] = [
    ["Ask first", levelled("ask").map((a) => `Changes in ${service(a)}`)],
    [
      "Allow",
      [
        ...levelled("full").map(
          (a) => `Listed changes in ${service(a)}, without asking`,
        ),
        ...people("trusted", "You still press Send"),
      ],
    ],
    [
      "Block",
      [
        ...(state.undrafted?.includes(bot.id)
          ? ["New email drafts, in any mailbox"]
          : []),
        ...people("blocked", ""),
        ...boxes
          .filter((box) => views?.get(box.id)?.mailbox?.only)
          .map((box) => `Everyone who isn’t trusted in ${title(box)}`),
      ],
    ],
  ];
  return (
    <div className="facts">
      <dl>
        {rows.map(([name, all]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>
              {all.length ? (
                all.map((one) => <div key={one}>{one}</div>)
              ) : (
                <small>Nothing</small>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

// What one bot may do, and what always asks. Every control here changes the same
// thing Marketplace changes, and Posse checks it again when it matters.
export function Permissions({
  bots,
  place,
  move,
  market,
  computer,
  sandbox,
}: {
  bots: Roster["bots"];
  place: Place;
  move: (place: Place) => void;
  // All connected apps, or one of them.
  market: (app?: string) => void;
  computer: (bot: string) => void;
  sandbox: () => void;
}) {
  const [state, set] = useState<AppState>();
  const [issue, fail] = useState("");
  const [busy, wait] = useState(false);
  const [views, see] = useState<{
    bot: string;
    all: Map<string, MailRulesView>;
  }>();
  const [unread, miss] = useState(false);
  // Counts changes, so everything that depends on one is read anew.
  const [keys, resetKeys] = useState(0);
  const [turned, turn] = useState(0);
  // A bot that is gone leaves an empty choice, never another bot.
  const bot = bots.find((b) => b.id === place.bot);
  const asking = bot?.id ?? bots[0]?.id;
  const request = useRef(0);
  const here = useRef(place);
  here.current = place;

  async function load() {
    if (!asking) return;
    const mine = ++request.current;
    try {
      const next = await appRequest(asking, "state");
      if (mine !== request.current) return;
      set(next);
      fail("");
    } catch (e) {
      if (mine === request.current) fail(problemOf(e));
    }
  }
  // A mailbox can come, go or need a new sign-in while this is open.
  const reload = useRef(load);
  reload.current = load;
  useEffect(() => {
    void reload.current();
    const again = () => void reload.current();
    window.addEventListener("focus", again);
    return () => {
      request.current++;
      window.removeEventListener("focus", again);
    };
  }, []);
  async function level(account: string, to: string) {
    if (busy || !bot) return;
    const mine = ++request.current;
    const grant = state?.grants.find(
      (g) => g.account === account && g.conversation === bot.id,
    );
    wait(true);
    fail("");
    try {
      const next = await appRequest(bot.id, "access", {
        id: account,
        level: to,
        revision: grant?.revision,
        generation: bot.generation,
      });
      if (mine === request.current) set(next);
    } catch (e) {
      // It may have changed somewhere else, so show how it is now.
      const next = await appRequest(bot.id, "state").catch(() => undefined);
      if (mine === request.current) {
        if (next) set(next);
        fail(problemOf(e));
      }
    } finally {
      wait(false);
    }
  }

  // Which mailbox the email on the card goes out from is for Posse to say.
  const { email } = place;
  const looking = !!email && place.mailbox === undefined;
  useEffect(() => {
    if (!looking) return;
    let gone = false;
    const settle = (mailbox: string) => {
      // They may have moved on to something else in the meantime.
      const now = here.current;
      if (!gone && now.email === email && now.mailbox === undefined)
        move({ ...now, mailbox, email: { ...email!, mailbox } });
    };
    appRequest(email!.bot, "mailRules", { id: email!.id }).then(
      (view: MailRulesView) => settle(view.mailbox?.id ?? ""),
      () => settle(""),
    );
    return () => {
      gone = true;
    };
  }, [looking, email?.id]);

  const boxes = state?.accounts.filter(isMailbox) ?? [];
  const mailbox = boxes.find((box) => box.id === place.mailbox);
  // Without an email it starts with one this bot can read, and stays on it.
  const first =
    boxes.find((box) =>
      state!.grants.some(
        (g) => g.account === box.id && g.conversation === bot?.id,
      ),
    ) ??
    boxes.find((box) => box.active) ??
    boxes[0];
  useEffect(() => {
    if (!email && place.mailbox === undefined && first)
      move({ ...place, mailbox: first.id });
  }, [email, place.mailbox, first?.id]);

  const all = JSON.stringify(boxes.map((box) => box.id));
  useEffect(() => {
    if (!bot || !state) return;
    let gone = false;
    const ids: string[] = JSON.parse(all);
    void Promise.allSettled(
      ids.map((account) => appRequest(bot.id, "mailRules", { account })),
    ).then((found) => {
      if (gone) return;
      see({
        bot: bot.id,
        all: new Map(
          found.flatMap((one, i) =>
            one.status === "fulfilled" ? [[ids[i], one.value]] : [],
          ),
        ),
      });
      miss(found.some((one) => one.status === "rejected"));
    });
    return () => {
      gone = true;
    };
  }, [bot?.id, all, turned, !state]);

  // Someone who comes from an email sees its rules at once. They stay in place
  // while the rest arrives, until the person moves. The dialog puts the keyboard
  // there itself, because it has to know first where that came from.
  const root = useRef<HTMLDivElement>(null);
  const rules = useRef<HTMLHeadingElement>(null);
  const [direct] = useState(looking);
  useEffect(() => {
    if (!direct) return;
    const pane = root.current!.closest(".preference-page")!;
    const place = () => {
      const top = rules.current?.getBoundingClientRect().top;
      if (top !== undefined)
        pane.scrollTop += top - pane.getBoundingClientRect().top - 14;
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(root.current!);
    const stop = () => watch.disconnect();
    const moves = ["wheel", "touchstart", "pointerdown", "keydown"];
    for (const kind of moves) pane.addEventListener(kind, stop, true);
    return () => {
      stop();
      for (const kind of moves) pane.removeEventListener(kind, stop, true);
    };
  }, []);
  // A part someone unfolded folds first. Then Settings closes.
  useEscape(true, () => folded(root.current));

  const accounts = state?.accounts.filter((a) => a.active || a.lapsed) ?? [];
  const known = views && views.bot === bot?.id ? views.all : undefined;
  const linked = accounts.length > 0;
  let content: ReactNode = null;
  if (bot)
    content = (
      <>
        {state && (
          <PermissionReview
            key={bot.id}
            bot={bot.id}
            state={state}
            revoked={() => {
              resetKeys((n) => n + 1);
              void load();
            }}
          />
        )}
        <h4>What asks first</h4>
        <Facts
          rows={[
            [
              "Emails",
              "Go out only when you press Send",
              "Also to trusted people, and from schedules.",
            ],
            [
              "App changes",
              "Ask by default",
              "Unless an account or a scoped rule allows it. A bot then still asks if the idea may come from something it read.",
            ],
            [
              "Linux desktop",
              "Asks for each request when enabled",
              "Your yes counts once and isn’t kept.",
            ],
          ]}
        />
        <h4>Exceptions for {bot.name}</h4>
        <small>
          Account and email settings before review mode and app rules apply.
        </small>
        {state && (known || !boxes.length) ? (
          <Exceptions state={state} views={known} boxes={boxes} bot={bot} />
        ) : (
          !issue && <small role="status">Checking…</small>
        )}
        {unread && (
          <small role="alert">
            Some email rules couldn’t be read, so they aren’t in this list.
          </small>
        )}

        <h4 ref={rules} tabIndex={-1} className="permission-rules">
          Email drafts and recipients
        </h4>
        {looking || (!state && !issue) ? (
          <small role="status">Checking…</small>
        ) : (
          state && (
            <>
              {boxes.length > 0 && (
                <div className="preference-group">
                  <label className="setting-row">
                    Mailbox
                    <select
                      aria-label="Mailbox"
                      value={mailbox?.id ?? ""}
                      onChange={(e) =>
                        move({ ...place, mailbox: e.target.value })
                      }
                    >
                      {!mailbox && (
                        <option value="" disabled>
                          Choose a mailbox
                        </option>
                      )}
                      {boxes.map((box) => (
                        <option key={box.id} value={box.id}>
                          {title(box)}
                          {box.address &&
                            boxes.some(
                              (x) => x !== box && x.address === box.address,
                            ) &&
                            " · " + service(box)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
              {mailbox?.lapsed && !mailbox.active && (
                <small role="status">
                  This mailbox needs a new sign-in before anything can be sent
                  from it. Its rules stay.
                </small>
              )}
              <MailRulesPanel
                // One bot, one mailbox. Nothing typed for one reaches another.
                key={bot.id + (mailbox?.id ?? "")}
                ask={(op, data) => appRequest(bot.id, op, data)}
                at={mailbox ? { account: mailbox.id } : {}}
                without={
                  boxes.length
                    ? "Choose a mailbox to see and change who is trusted or blocked in it."
                    : undefined
                }
                recipients={
                  mailbox &&
                  email?.bot === bot.id &&
                  email.mailbox === mailbox.id
                    ? email.people
                    : []
                }
                changed={() => {
                  turn((n) => n + 1);
                  void load();
                }}
              />
            </>
          )
        )}

        <h4>Connected apps</h4>
        {linked && !onPlan(bot.auth) && (
          <small>
            {bot.name}’s model can’t use apps by itself. You can still run an
            action in Marketplace.
          </small>
        )}
        {linked && !state!.configured && (
          <small>Composio is disconnected, so no app can be used.</small>
        )}
        {accounts.map((account) => {
          const app = appOf(account);
          if (!app) return null;
          const grant = state!.grants.find(
            (g) => g.account === account.id && g.conversation === bot.id,
          );
          return (
            <div
              key={account.id + bot.id}
              className="preference-group permission-app"
              role="group"
              aria-label={service(account)}
            >
              <div className="permission-name">
                {isMailbox(account) ? (
                  <Mail aria-hidden />
                ) : (
                  <Mark name={app.name} />
                )}
                <span>
                  {service(account)}
                  {(account as { address?: string }).address && (
                    <small>{title(account)}</small>
                  )}
                </span>
              </div>
              {account.active ? (
                <AppAccess
                  app={app}
                  account={account}
                  bot={bot}
                  grant={grant}
                  busy={busy}
                  undrafted={!!state!.undrafted?.includes(bot.id)}
                  folded
                  allow={(to) => void level(account.id, to)}
                />
              ) : (
                <div className="permission-lapsed">
                  <small>
                    {app.name} ended this sign-in, so no bot can use it.
                    {grant && ` ${bot.name} keeps its access for later.`}
                  </small>
                  <button type="button" onClick={() => market(app.id)}>
                    Sign in again
                  </button>
                </div>
              )}
            </div>
          );
        })}
        {state && !linked && (
          <small>
            No app is connected with Composio. A new account gives no bot access
            until you choose one.
          </small>
        )}
        <div className="page-rows">
          <PageRow
            page="Marketplace"
            label="Apps and tools in Marketplace"
            open={() => market()}
          />
        </div>
        <small>
          Tools you add there directly only read. You choose which bots can use
          each one.
        </small>

        <h4>On this computer</h4>
        <Facts
          rows={[
            [
              "Linux desktop",
              keyAuth(bot.auth)
                ? "Not with an API key"
                : bot.private_display
                  ? "Asks for each request when enabled"
                  : "This bot has none",
              "A bot can open sites and a few apps there. It leaves passwords, and buttons such as Send or Buy, to you.",
            ],
            [
              "Files",
              "Only attachments, when enabled",
              "Posse gives no bot access to the folders on this computer.",
            ],
            [
              "Other apps",
              "No access",
              "A bot can’t control the apps on this computer.",
            ],
            [
              "Commands",
              "Only you can run them",
              "They run in a private Linux sandbox without a network.",
            ],
          ]}
        />
        <div className="page-rows">
          {bot.private_display && (
            <PageRow
              page="Computer"
              label={`${bot.name}’s computer`}
              open={() => computer(bot.id)}
            />
          )}
          <PageRow
            page="Sandbox"
            label={`${bot.name}’s sandbox`}
            open={sandbox}
          />
        </div>
        <ClientAccess
          key={bot.id + ":" + bot.generation + ":" + keys}
          bot={bot.id}
          generation={bot.generation}
        />
      </>
    );
  return (
    <div className="permissions" ref={root}>
      <div className="preference-group">
        <label className="setting-row">
          Bot
          <select
            aria-label="Bot"
            value={bot?.id ?? ""}
            onChange={(e) =>
              // The mailbox stays, unless an email still has to say which.
              move({
                bot: e.target.value,
                mailbox: place.mailbox,
                email: looking ? undefined : email,
              })
            }
          >
            {!bot && (
              <option value="" disabled>
                Choose a bot
              </option>
            )}
            {bots.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <small>
        {bot
          ? "These settings are for one bot. Other bots keep their own."
          : "This bot is paused or gone. Choose another one."}
      </small>
      {issue && (
        <div className="permission-lapsed">
          <small role="alert">{issue}</small>
          {!state && (
            <button type="button" onClick={() => void load()}>
              Try again
            </button>
          )}
        </div>
      )}
      {content}
    </div>
  );
}
