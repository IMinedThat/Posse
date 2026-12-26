import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type ComponentType,
} from "react";
import {
  SlidersHorizontal,
  UserRound,
  RefreshCw,
  Info,
  Bot,
  Blocks,
  Bell,
  Laptop,
  Monitor,
  ChartNoAxesCombined,
  Vault,
  Keyboard,
  KeyRound,
  ChevronRight,
  ChevronLeft,
  Search,
  MessagesSquare,
  ShieldCheck,
} from "lucide-react";
import { PersonalVaultPanel } from "./personal-vault.tsx";
import { Personalization } from "./settings-memory.tsx";
import { AccountsPage } from "./accounts.tsx";
import { circle, droplet } from "./avatar.tsx";
import { Appearance } from "./appearance.tsx";
import { UpdateSettings, useUpdates } from "./updates.tsx";
import { Notifications } from "./notifications.tsx";
import { putAway } from "./put-away.tsx";
import { PageRow } from "./bot-settings.tsx";
import { Devices } from "./routines.tsx";
import { api, modelOf, type Roster } from "./bots.tsx";

const defaults = {
  displayName: "",
  // Read only. Older bots with ID zero still use this Mac’s original choice.
  roundAvatar: true,
  newBotAvatar: 0,
  starters: false,
  previews: true,
  banners: true,
  pinnedBots: [] as string[],
  unreadBots: [] as string[],
  groupOrder: [] as string[],
  mutedBots: [] as string[],
  snoozedUntil: {} as Record<string, number>,
  sendOnEnter: true,
  preferLocal: false,
  size: "Default",
};
type Options = typeof defaults;
const legacyKey = "anybot.preferences";
function readOptions(key: string): Options {
  try {
    const raw = localStorage.getItem(key);
    return { ...defaults, ...JSON.parse(raw || "{}") };
  } catch {
    return defaults;
  }
}
export function useOptions(workspace?: string) {
  // Keep the first local installation’s existing choices. Never carry an
  // unscoped profile into a server login or a different workspace.
  const key = workspace === undefined ? legacyKey : legacyKey + "." + workspace;
  function initial() {
    let from = key;
    try {
      if (
        workspace &&
        !sessionStorage.webOwner &&
        localStorage.getItem(key) === null
      )
        from = legacyKey;
    } catch {}
    return {
      key,
      options: workspace === "" ? defaults : readOptions(from),
      storageError: false,
    };
  }
  const [state, set] = useState(initial);
  if (state.key !== key) set(initial());
  useEffect(() => {
    if (workspace === "") return;
    try {
      if (
        workspace &&
        !sessionStorage.webOwner &&
        localStorage.getItem(key) === null
      ) {
        const old = localStorage.getItem(legacyKey);
        if (old !== null) {
          localStorage.setItem(key, old);
          localStorage.removeItem(legacyKey);
        }
      }
    } catch {
      set((prev) => ({ ...prev, storageError: true }));
    }
    function sync(event: StorageEvent) {
      if (event.key === key || event.key === null)
        set({ key, options: readOptions(key), storageError: false });
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  function change(patch: Partial<Options>) {
    const options = { ...state.options, ...patch };
    try {
      if (workspace === "") throw Error();
      localStorage.setItem(key, JSON.stringify(options));
      set({ key, options, storageError: false });
    } catch {
      set({ key, options, storageError: true });
    }
  }
  return { options: state.options, storageError: state.storageError, change };
}
// Seven places people return to. The rest is one row deeper or one search away.
const sections = [
  [
    "General",
    SlidersHorizontal,
    "appearance theme light dark grouping avatar startup login name profile",
  ],
  [
    "Accounts",
    KeyRound,
    "chatgpt claude openai anthropic google gemini grok openrouter opencode zen ollama compatible elevenlabs voice api key sign in connect plan provider model",
  ],
  [
    "Permissions",
    ShieldCheck,
    "approval approve ask first allow trust block email rules recipients drafts access apps files commands sandbox safety",
  ],
  ["Vault", Vault, "personal login password contact environment secret keychain import"],
  ["Computer", Monitor, "screens previews desktop"],
  ["Usage", ChartNoAxesCombined, "cost models tokens spend alert"],
  ["About", Info, "version licenses open source notices update"],
  [
    "Personalization",
    UserRound,
    "language style reply memory import notes profile",
  ],
  ["Chats", MessagesSquare, "message text size enter keyboard local"],
  [
    "Bots",
    Bot,
    "model instructions memory pause resume archive deleted put back restore inactive",
  ],
  [
    "Connectors",
    Blocks,
    "plugins integrations marketplace permissions connected apps composio gmail github google",
  ],
  ["Notifications", Bell, "alerts banners"],
  ["Devices", Laptop, "pair mobile phone revoke"],
  ["Shortcuts", Keyboard, "keys commands keyboard hotkeys"],
] as const;
const primary = 7;
export type Template = {
  color?: string | null;
  role_label?: string;
  category?: string;
  name: string;
  avatar: number;
  instructions: string;
};
export const templates: Template[] = [
  {
    name: "Day Planner",
    avatar: 2,
    instructions:
      "Help me plan my day. Start by asking about fixed commitments, then suggest realistic time blocks with breaks.",
  },
  {
    name: "Writing Partner",
    avatar: 7,
    instructions:
      "Edit my drafts while keeping my voice. Ask about the audience when it is unclear and flag claims that need evidence.",
  },
  {
    name: "Travel Planner",
    avatar: 1,
    instructions:
      "Build itineraries around my dates, budget and pace. Distinguish estimates from confirmed details. Ask before booking anything.",
  },
  {
    name: "Meeting Notes",
    avatar: 8,
    instructions:
      "Turn meeting notes into decisions, open questions and next steps. Include owners and due dates only when stated.",
  },
  {
    name: "Study Coach",
    avatar: 9,
    instructions:
      "Teach one concept at a time with examples. Ask a short practice question before moving on.",
  },
  {
    name: "Code Reviewer",
    avatar: 6,
    instructions:
      "Review code for correctness, clarity and missing tests. Explain the impact of each issue and propose a small fix.",
  },
];
type Portrait = ComponentType<{ id: number; color?: string | null }>;
export function Templates({
  create,
  Face,
}: {
  create: (template: Template) => void;
  Face: Portrait;
}) {
  const [query, filter] = useState("");
  const shown = templates.filter((t) =>
    (t.name + " " + t.instructions)
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  return (
    <div className="templates">
      <label className="search">
        <Search />
        <input
          placeholder="Find bots"
          value={query}
          onChange={(e) => filter(e.target.value)}
        />
      </label>
      <h3>Bot templates</h3>
      <small>
        Choose a starting point, then edit the instructions before creating your
        bot.
      </small>
      <div className="market-grid">
        {shown.map((t) => (
          <button className="template" key={t.name} onClick={() => create(t)}>
            <Face id={t.avatar} />
            <span>
              <b>{t.name}</b>
              <small>{t.instructions}</small>
            </span>
            <ChevronRight />
          </button>
        ))}
      </div>
      {!shown.length && <small>No matching bots.</small>}
    </div>
  );
}
function Toggle({
  title,
  on,
  toggle,
  disabled,
}: {
  disabled?: boolean;
  title: string;
  on: boolean;
  toggle: () => void;
}) {
  return (
    <button
      disabled={disabled}
      role="switch"
      aria-checked={on}
      className="setting-row"
      onClick={toggle}
    >
      {title}
      <i />
    </button>
  );
}
// Says how this copy got here and who updates it.
function distribution() {
  if (document.documentElement.classList.contains("desktop"))
    return "Desktop app, built locally. Rebuild it to update.";
  if (sessionStorage.webOwner)
    return "Self-hosted server. Its owner installs updates.";
  return "Local workspace opened in a browser.";
}
function About() {
  const [licenses, set] = useState("");
  const updates = useUpdates();
  return (
    <>
      <div className="preference-group">
        <div className="setting-row">
          <strong>Posse</strong>
          <small>Version {__ANY_BOT_VERSION__}</small>
        </div>
      </div>
      {updates.info?.available ? (
        <UpdateSettings updates={updates} />
      ) : (
        <small>{updates.info && distribution()}</small>
      )}
      <details
        className="notices"
        onToggle={(e) => {
          if (!e.currentTarget.open) return;
          void fetch("/third-party/web-licenses.md")
            .then((r) => {
              if (!r.ok) throw Error();
              return r.text();
            })
            .then(set)
            .catch(() =>
              set(
                "Couldn’t load the bundled notices. Close and reopen to retry.",
              ),
            );
        }}
      >
        <summary>Open source licenses</summary>
        <pre>{licenses || "Loading…"}</pre>
      </details>
    </>
  );
}

function LoginSetting({ bot }: { bot: string }) {
  const [enabled, set] = useState<boolean>(),
    [error, fail] = useState(false),
    [busy, lock] = useState(false),
    [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    fail(false);
    set(undefined);
    void api("preferences", bot, { op: "desktopLogin" })
      .then((r) => {
        if (active && r.available) set(r.enabled);
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [bot, attempt]);
  if (enabled === undefined)
    return error ? (
      <button className="setting-row" onClick={() => retry(attempt + 1)}>
        Couldn’t check startup. Try again
      </button>
    ) : null;
  return (
    <>
      <h4>Startup</h4>
      <div className="preference-group">
        <Toggle
          title="Open Posse when I log in"
          disabled={busy}
          on={enabled}
          toggle={() => {
            fail(false);
            lock(true);
            void api("preferences", bot, {
              op: "desktopLogin",
              enabled: !enabled,
            })
              .then((r) => {
                if (!r.available) throw Error();
                set(r.enabled);
              })
              .catch(() => fail(true))
              .finally(() => lock(false));
          }}
        />
      </div>
      <small role="status">
        {busy
          ? "Updating login item…"
          : error
            ? "Couldn’t change your login item."
            : "Routines can run while Posse is open and your Mac is awake."}
      </small>
    </>
  );
}
// Only for someone who signed in to a server of their own in a browser.
export async function signOut() {
  const response = await fetch("/owner-logout", {
    method: "POST",
    headers: { authorization: "Bearer " + sessionStorage.workspace },
  });
  if (!response.ok && response.status !== 401) throw Error();
  sessionStorage.removeItem("webOwner");
  sessionStorage.removeItem("workspace");
  location.reload();
}
export function SettingsMenu({
  pauseAll,
  options,
  storageError,
  change,
  bots,
  Face,
  groupControl,
  restore,
  edit,
  market,
  usage,
  permissions,
  computer,
  local,
  active,
  section,
  go,
}: ReturnType<typeof useOptions> & {
  bots: Roster["bots"];
  Face: Portrait;
  groupControl: ReactNode;
  pauseAll: () => void;
  restore?: () => void;
  edit: (i: number) => void;
  market: (apps?: boolean) => void;
  usage?: ReactNode;
  permissions?: ReactNode;
  computer: () => void;
  // Whether this computer has a model of its own.
  local: boolean;
  active: string;
  section: string;
  go: (section: string) => void;
}) {
  const [query, filter] = useState(""),
    [deviceBot, select] = useState(active),
    [logoutFailed, warnLogout] = useState(false);
  const wanted = query.toLowerCase().trim();
  const visible = wanted
    ? sections.filter(([name, , terms]) =>
        (name + " " + terms).toLowerCase().includes(wanted),
      )
    : sections.slice(0, primary);
  const page = wanted
    ? (visible.find(([name]) => name === section)?.[0] ?? visible[0]?.[0])
    : section;
  const nested = sections.slice(primary).some(([name]) => name === page);
  const place = nested && !wanted ? "General" : page;
  // Returning to General puts focus on the row that was opened.
  const root = useRef<HTMLDivElement>(null);
  const left = useRef("");
  const opened = useRef(false);
  useEffect(() => {
    if (wanted) return;
    // Opened right at such a page, the window places the focus itself and
    // remembers where it came from.
    if (!opened.current) {
      opened.current = true;
      left.current = nested ? section : "";
      return;
    }
    root.current
      ?.querySelector<HTMLElement>(
        nested ? ".settings-back" : '[data-page="' + left.current + '"]',
      )
      ?.focus();
    left.current = nested ? section : "";
  }, [section, nested, wanted]);
  return (
    <div className="preferences" ref={root}>
      <nav aria-label="Settings sections">
        <label className="search">
          <Search />
          <input
            aria-label="Search settings"
            placeholder="Search settings"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        </label>
        {visible.map(([name, Icon]) => (
          <button
            key={name}
            aria-current={place === name ? "page" : undefined}
            onClick={() => {
              go(name);
              filter("");
            }}
          >
            <Icon />
            {name}
          </button>
        ))}
      </nav>
      <div className="preference-page" key={page}>
        <h3>
          {nested && !wanted && (
            <button
              className="settings-back"
              aria-label="Back to General"
              onClick={() => go("General")}
            >
              <ChevronLeft />
            </button>
          )}
          {page ?? "No matching settings"}
        </h3>
        {storageError && (
          <small role="alert">
            Couldn’t save preferences on this device. Changes apply in this
            window only.
          </small>
        )}
        {page === "About" && <About />}
        {page === "Accounts" && <AccountsPage key={active} bot={active} />}
        {page === "Personalization" && (
          <Personalization bots={bots} active={active} />
        )}
        {page === "General" && (
          <>
            <div className="preference-group settings-identity page-rows">
              <label className="display-name">
                <b aria-hidden="true">
                  {Array.from(
                    options.displayName.trim() || "You",
                  )[0].toUpperCase()}
                </b>
                Your name
                <input
                  autoComplete="off"
                  maxLength={40}
                  placeholder="You"
                  value={options.displayName}
                  onChange={(e) => change({ displayName: e.target.value })}
                />
              </label>
              <PageRow
                page="Personalization"
                icon={<UserRound />}
                value="Language & memory"
                open={go}
              />
            </div>
            {active && <LoginSetting key={active} bot={active} />}
            {sessionStorage.webOwner && (
              <button
                className="setting-row"
                onClick={() => signOut().catch(() => warnLogout(true))}
              >
                Sign out of this server
              </button>
            )}
            {logoutFailed && (
              <small role="alert">
                Couldn’t reach the server. Reconnect to sign out.
              </small>
            )}
            <h4>Display</h4>
            <div className="preference-group">
              <Appearance />
              <label className="setting-row">
                Avatar for new bots
                <select
                  value={options.newBotAvatar}
                  onChange={(e) =>
                    change({ newBotAvatar: Number(e.target.value) })
                  }
                >
                  <option value={0}>Automatic</option>
                  <option value={circle}>Circle</option>
                  <option value={droplet}>Droplet</option>
                </select>
              </label>
            </div>
            <h4>Sidebar</h4>
            <div className="preference-group">
              {groupControl}
              <label className="starter-setting">
                <input
                  type="checkbox"
                  role="switch"
                  checked={options.starters}
                  onChange={(e) => change({ starters: e.target.checked })}
                />{" "}
                Suggest bots in the sidebar
              </label>
            </div>
            <h4>More</h4>
            <div className="preference-group page-rows">
              <PageRow
                page="About"
                label="Updates"
                value={__ANY_BOT_VERSION__}
                icon={<RefreshCw />}
                open={go}
              />
              {sections
                .slice(primary)
                .filter(([name]) => name !== "Personalization")
                .map(([name, Icon]) => (
                  <PageRow key={name} page={name} icon={<Icon />} open={go} />
                ))}
            </div>
          </>
        )}
        {page === "Chats" && (
          <>
            <div className="preference-group">
              <label className="setting-row">
                Message size
                <select
                  value={options.size}
                  onChange={(e) => change({ size: e.target.value })}
                >
                  {["Small", "Default", "Large"].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              {local && (
                <Toggle
                  title="Answer simple cloud questions locally"
                  on={options.preferLocal}
                  toggle={() => change({ preferLocal: !options.preferLocal })}
                />
              )}
              <Toggle
                title="Enter sends a message"
                on={options.sendOnEnter}
                toggle={() => change({ sendOnEnter: !options.sendOnEnter })}
              />
            </div>
            <small>
              {local && options.preferLocal && (
                <>
                  Greetings and short definitions or facts use an installed
                  model without chat history. These replies stay out of what
                  later cloud messages include.
                  <br />
                </>
              )}
              Shift-Enter adds a line. ⌘ or Ctrl + Enter always sends.
            </small>
          </>
        )}
        {page === "Permissions" && permissions}
        {page === "Vault" && <PersonalVaultPanel bots={bots} />}
        {page === "Usage" && (
          <>
            {usage ?? <small>Choose an active bot to see its usage.</small>}
          </>
        )}
        {page === "Computer" && (
          <>
            <h4>Computer access</h4>
            <div className="preference-group">
              {bots.find((b) => b.id === active)?.private_display ? (
                <button className="setting-row" onClick={computer}>
                  <Monitor />
                  Open {bots.find((b) => b.id === active)?.name}’s computer
                  <ChevronRight />
                </button>
              ) : (
                <div className="setting-row">
                  <small>Choose an active bot to open a computer.</small>
                </div>
              )}
              <Toggle
                title="Show live computer previews"
                on={options.previews}
                toggle={() => change({ previews: !options.previews })}
              />
            </div>
            <small>
              Only running private displays can appear in Activity. Shared
              browsers stay hidden.
            </small>
          </>
        )}
        {page === "Bots" && (
          <>
            {restore && (
              <button className="setting-row" onClick={restore}>
                {putAway} <ChevronRight />
              </button>
            )}
            {bots.map((b, i) => (
              <button
                className="setting-row"
                key={b.id}
                onClick={() => edit(i)}
              >
                <Face id={b.avatar} color={b.color} />
                <span>
                  {b.name}
                  <small>{modelOf(b)}</small>
                </span>
                <ChevronRight />
              </button>
            ))}
            {bots.length > 0 && (
              <details>
                <summary>Pause all bots</summary>
                <small>
                  Finish active work and release shared logins first. You can
                  resume each bot from Paused and deleted bots. Schedules stay
                  off until you turn them on again.
                </small>
                <button className="setting-row" onClick={pauseAll}>
                  Pause all {bots.length} active{" "}
                  {bots.length === 1 ? "bot" : "bots"}
                </button>
              </details>
            )}
          </>
        )}
        {page === "Connectors" && (
          <>
            <button className="setting-row" onClick={() => market(true)}>
              <Blocks />
              Connected apps
              <ChevronRight />
            </button>
            <small>
              Set up Composio for Google Workspace and GitHub. Choose which bots
              can read, draft or make changes.
            </small>
            <button className="setting-row" onClick={() => market()}>
              <Blocks />
              Manage connectors
              <ChevronRight />
            </button>
            <small>
              Find installed tools across your workspace. Choose which bots can
              use each tool. A provider may require a separate sign-in for each
              bot.
            </small>
          </>
        )}
        {page === "Notifications" && (
          <>
            <Toggle
              title="Show in-app banners"
              on={options.banners}
              toggle={() => change({ banners: !options.banners })}
            />
            <small>
              See updates from other bots while you chat. Reviews remain
              available in Search chats.
            </small>
            <Notifications />
          </>
        )}
        {page === "Devices" && (
          <>
            <label className="setting-row">
              Bot
              <select
                value={deviceBot}
                onChange={(e) => select(e.target.value)}
              >
                {bots.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
            <Devices key={deviceBot} bot={deviceBot} />
          </>
        )}
        {page === "Shortcuts" && (
          <>
            <div className="preference-group">
              <Toggle
                title="Enter sends a message"
                on={options.sendOnEnter}
                toggle={() => change({ sendOnEnter: !options.sendOnEnter })}
              />
              <div className="setting-row">
                New line<kbd>Shift + Enter</kbd>
              </div>
            </div>
            <h4>In a chat</h4>
            <div className="preference-group">
              {[
                ["Search chats", "K"],
                ...(innerWidth > 640 ? [["Show or hide bot list", "B"]] : []),
                ["Choose a model", "Shift + M"],
                ...bots.slice(0, 2).map((b, i) => [b.name, String(i + 1)]),
                ["Focus composer", "/"],
                ["Bot settings or group details", ","],
                ["Send message", "Enter"],
              ].map(([label, key]) => (
                <div key={key} className="setting-row">
                  {label}
                  <kbd>
                    {navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl + "}
                    {key}
                  </kbd>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
