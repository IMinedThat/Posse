import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type ComponentType,
} from "react";
import {
  SlidersHorizontal,
  Info,
  Bot,
  Blocks,
  Bell,
  Laptop,
  Monitor,
  ChartNoAxesCombined,
  Keyboard,
  KeyRound,
  ChevronRight,
  ChevronLeft,
  Search,
  MessagesSquare,
} from "lucide-react";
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
export function useOptions() {
  const [options, set] = useState<Options>(() => {
    try {
      return {
        ...defaults,
        ...JSON.parse(localStorage.getItem("anybot.preferences") || "{}"),
      };
    } catch {
      return defaults;
    }
  });
  const [storageError, warn] = useState(false);
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key !== "anybot.preferences") return;
      try {
        set({ ...defaults, ...JSON.parse(event.newValue || "{}") });
      } catch {
        warn(true);
      }
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  function change(patch: Partial<Options>) {
    const next = { ...options, ...patch };
    set(next);
    try {
      localStorage.setItem("anybot.preferences", JSON.stringify(next));
      warn(false);
    } catch {
      warn(true);
    }
  }
  return { options, change, storageError };
}
// Five places people return to. The rest is one row deeper or one search away.
const sections = [
  [
    "General",
    SlidersHorizontal,
    "appearance theme light dark grouping avatar motion startup name",
  ],
  [
    "Accounts",
    KeyRound,
    "chatgpt claude openai anthropic google gemini elevenlabs voice api key sign in connect plan provider model",
  ],
  ["Computer", Monitor, "screens previews desktop"],
  ["Usage", ChartNoAxesCombined, "cost models tokens spend alert"],
  ["About", Info, "version licenses open source notices update"],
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
  ["Shortcuts", Keyboard, "keys commands"],
] as const;
const primary = 5;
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
}: {
  title: string;
  on: boolean;
  toggle: () => void;
}) {
  return (
    <button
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
  const { info } = useUpdates();
  return (
    <>
      <div className="setting-row">
        <strong>Posse</strong>
        <small>Version {__ANY_BOT_VERSION__}</small>
      </div>
      {info?.available ? (
        <UpdateSettings />
      ) : (
        <small>{info && distribution()}</small>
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
    [error, fail] = useState(false);
  useEffect(() => {
    let active = true;
    void api("preferences", bot, { op: "desktopLogin" })
      .then((r) => {
        if (active && r.available) set(r.enabled);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [bot]);
  if (enabled === undefined) return null;
  return (
    <>
      <h4>Startup</h4>
      <div className="preference-group">
        <Toggle
          title="Open Posse when I log in"
          on={enabled}
          toggle={() => {
            fail(false);
            void api("preferences", bot, {
              op: "desktopLogin",
              enabled: !enabled,
            })
              .then((r) => set(r.enabled))
              .catch(() => fail(true));
          }}
        />
      </div>
      <small>
        {error
          ? "Couldn’t change your login item."
          : "Routines can run while Posse is open and your Mac is awake."}
      </small>
    </>
  );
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
  computer: () => void;
  // Whether this computer has a model of its own.
  local: boolean;
  active: string;
  section: string;
  go: (section: string) => void;
}) {
  const [query, filter] = useState(""),
    [deviceBot, select] = useState(active);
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
  useEffect(() => {
    root.current
      ?.querySelector<HTMLElement>(
        nested ? ".settings-back" : '[data-page="' + left.current + '"]',
      )
      ?.focus();
    left.current = nested ? section : "";
  }, [section, nested]);
  return (
    <div className="preferences" ref={root}>
      <nav aria-label="Settings sections">
        <label className="search">
          <Search />
          <input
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
        {page === "Accounts" && <AccountsPage bot={active} />}
        {page === "General" && (
          <>
            <label className="display-name">
              Your name
              <input
                autoComplete="off"
                maxLength={40}
                placeholder="You"
                value={options.displayName}
                onChange={(e) => change({ displayName: e.target.value })}
              />
            </label>
            <LoginSetting bot={active} />
            {sessionStorage.webOwner && (
              <button
                className="setting-row"
                onClick={async () => {
                  try {
                    const response = await fetch("/owner-logout", {
                      method: "POST",
                      headers: {
                        authorization: "Bearer " + sessionStorage.workspace,
                      },
                    });
                    if (!response.ok && response.status !== 401) throw Error();
                    sessionStorage.removeItem("webOwner");
                    sessionStorage.removeItem("workspace");
                    location.reload();
                  } catch {
                    window.alert(
                      "Couldn’t reach the server. Reconnect to sign out.",
                    );
                  }
                }}
              >
                Sign out of this server
              </button>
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
                  checked={options.starters}
                  onChange={(e) => change({ starters: e.target.checked })}
                />{" "}
                Suggest bots in the sidebar
              </label>
            </div>
            <h4>More</h4>
            <div className="preference-group page-rows">
              {sections.slice(primary).map(([name, Icon]) => (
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
        {page === "Usage" && (
          <>
            <h4>{bots.find((b) => b.id === active)?.name}</h4>
            {usage ?? <small>Choose an active bot to see its usage.</small>}
          </>
        )}
        {page === "Computer" && (
          <>
            <h4>Computer access</h4>
            {bots.find((b) => b.id === active)?.private_display ? (
              <button className="setting-row" onClick={computer}>
                <Monitor />
                Open {bots.find((b) => b.id === active)?.name}’s computer
                <ChevronRight />
              </button>
            ) : (
              <small>Choose an active bot to open a computer.</small>
            )}
            <Toggle
              title="Show live computer previews"
              on={options.previews}
              toggle={() => change({ previews: !options.previews })}
            />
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
        {page === "Shortcuts" &&
          [
            ["Search chats", "K"],
            ...bots.slice(0, 2).map((b, i) => [b.name, String(i + 1)]),
            ["Focus composer", "/"],
            ["Bot settings", ","],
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
    </div>
  );
}
