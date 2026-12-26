import { folded, useEscape } from "./escape.ts";
import {
  ConnectedApps,
  appRequest,
  shelfOf as shelfOfApp,
  troubled,
} from "./connected-apps.tsx";
import { repeat } from "./repeat.ts";
import { apps } from "../controller/app-catalog.ts";
import {
  shelves,
  type AppState,
  type Shelf,
} from "../controller/app-actions.ts";
import { marks, Mark } from "./connector-logos.tsx";
import "./connector-logos.css";
import { official, listed, host } from "../controller/official.ts";
import {
  encode,
  fieldsFor,
  ready,
  type Values,
} from "../controller/tool-form.ts";
import { readAddress } from "../controller/connector-address.ts";
import type { Suggestion } from "../controller/connector-suggest.ts";
import { find, rank } from "./market-find.ts";
import { BotShelf } from "./market-bot.tsx";
import type { Skill } from "./teach.tsx";
import "./market.css";
import { ToolFields } from "./tool-fields.tsx";
import { Fragment, useEffect, useRef, useState } from "react";
import {
  AudioLines,
  BookOpen,
  ChartNoAxesCombined,
  ChevronRight,
  Clock3,
  Globe,
  RefreshCw,
  Search,
  ArrowLeft,
  Plug,
  Server,
} from "lucide-react";

const managedHost = "https://mcp.composio.dev/";
function managedConnection(raw: string) {
  try {
    return new URL(raw).origin === managedHost.slice(0, -1);
  } catch {
    return false;
  }
}
const catalog = {
  clock: {
    name: "Workspace clock",
    icon: Clock3,
    detail: "Read the date, time and time zone on this computer.",
    source: "Local · Built into Posse",
  },
  learn: {
    name: "Microsoft Learn",
    icon: BookOpen,
    detail: "Search Microsoft documentation. Only your query is sent.",
    source: "Official · learn.microsoft.com",
  },
  docs: {
    name: "OpenAI Docs",
    icon: BookOpen,
    detail: "Search the developer documentation. Only your query is sent.",
    source: "Official · developers.openai.com",
  },
  grafana: {
    name: "Grafana",
    icon: ChartNoAxesCombined,
    detail: "Search dashboard titles with a Viewer service account.",
    source: "Official · Grafana MCP 2.10.0",
  },
  custom: {
    name: "Custom HTTPS",
    icon: Globe,
    detail: "Choose one public tool marked read-only by its publisher.",
    source: "Advanced · Guarded connection",
  },
};
// Only catalog identities select artwork. A custom tool can have any name.
function ConnectorLogo({ provider, url }: { provider: Provider; url: string }) {
  const name =
    provider === "custom"
      ? (listed(url)?.name ?? (managedConnection(url) ? "Composio" : undefined))
      : catalog[provider]?.name;
  const mark = name && marks.get(name);
  if (!mark) {
    const Fallback =
      name === "Granola" || name === "Wispr Flow"
        ? AudioLines
        : (catalog[provider]?.icon ?? Plug);
    return <Fallback aria-hidden="true" />;
  }
  return <Mark name={name} />;
}
// Long shelves start short. Search and the shelf's own tab show everything.
const preview = 6;
const notes: Partial<Record<Shelf, string>> = {
  "Google Workspace":
    "Connect through Composio for reads and writes, or use your own Google Cloud project for direct reads.",
  "Mail and meetings": "Choose an account, then decide which bots can use it.",
};
const shelfOf: Record<Provider, Shelf> = {
  clock: "Everyday",
  learn: "For developers",
  docs: "For developers",
  grafana: "For developers",
  custom: "Advanced",
};
type Provider = keyof typeof catalog;
type Bot = { name: string; generation?: number; auth?: string };
type Item = {
  account_alias?: string;
  id: string;
  provider: Provider;
  url: string;
  tool: string;
  revision: string;
  status: string;
  pin: string;
  route: string;
  authenticated: boolean;
  enabled: boolean;
  issue: string | null;
  checked: string | null;
  inputs: object | null;
};
type Account = { url: string; label: string };
type Tool = {
  name: string;
  description: string;
  fingerprint: string;
  inputSchema: object;
};
async function api(bot: string, data: object) {
  const response = await fetch("/integrations?conversation=" + bot, {
    method: "POST",
    headers: { authorization: "Bearer " + sessionStorage.getItem("workspace") },
    body: JSON.stringify(data),
  });
  const body = await response.json();
  if (!response.ok) throw Error(body.error ?? "Reconnect to the workspace.");
  return body;
}
const message = (e: unknown) =>
  e instanceof Error ? e.message : "Reconnect to the workspace.";
function routeName(route?: string | null) {
  if (route === undefined) return "Checking availability…";
  if (!route) return "Unavailable on this setup";
  if (route.includes("relay")) return "Via protected relay";
  return route.startsWith("Native") ? "Direct from this bot" : "Via Posse";
}
// "notion-search" under Notion is just "Search".
const readable = (tool: string, by = "") =>
  tool
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(new RegExp("^" + by + " (?=.)", "i"), "")
    .replace(/^./, (c) => c.toUpperCase());
const service = (item: { provider: Provider; url: string }) =>
  item.provider === "custom"
    ? listed(item.url)?.name
    : catalog[item.provider].name;
const title = (item: Item) =>
  (item.provider !== "custom"
    ? catalog[item.provider].name
    : !listed(item.url)
      ? item.tool
      : listed(item.url)!.tool === item.tool
        ? listed(item.url)!.name
        : listed(item.url)!.name +
          " · " +
          readable(item.tool, listed(item.url)!.name)) +
  (item.account_alias ? " · " + item.account_alias : "");
export function useIntegrations(
  bot: string,
  active: boolean,
  generation?: number,
) {
  const [routes, setRoutes] = useState<
    Partial<Record<Provider, string | null>>
  >({});
  const [items, set] = useState<Item[]>([]);
  const [redirect, setRedirect] = useState("");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [error, fail] = useState("");
  const request = useRef(0);
  async function refresh() {
    const n = ++request.current;
    try {
      const b = await api(bot, { action: "list" });
      if (n === request.current) {
        setRoutes(b.capabilities);
        set(b.items);
        setAccounts(b.accounts);
        setRedirect(b.redirect);
        fail("");
      }
    } catch (e) {
      if (n === request.current) fail(message(e));
    }
  }
  useEffect(() => {
    set([]);
    if (!active) return;
    void refresh();
    const stop = repeat(refresh, 3500, Infinity);
    return () => {
      request.current++;
      stop();
    };
  }, [bot, active, generation]);
  return { items, accounts, refresh, error, routes, redirect };
}
// A service from the library is checked on every use, so it can be used right
// away. Anything else needs one successful reading first.
const usable = (i: Item) =>
  i.enabled &&
  (i.provider === "custom" && listed(i.url)
    ? ["Ready to check", "Verified", "Check failed"].includes(i.status)
    : i.status === "Verified" ||
      (i.provider !== "custom" && i.status === "Ready to check"));
export function taskAccess(items: Item[]) {
  return items
    .filter(
      (i) =>
        i.enabled &&
        i.status === "Verified" &&
        (i.provider !== "grafana" || i.authenticated),
    )
    .map((i) => service(i) ?? "");
}
const broken = (item: Item) =>
  item.enabled &&
  (!!item.issue || ["Repair needed", "Sign in"].includes(item.status));
// Connectors are managed in Marketplace. Only one that stopped working for
// this bot is worth interrupting its Library.
export function ConnectionIssues({
  bot,
  open,
}: {
  bot: string;
  open: () => void;
}) {
  const { items } = useIntegrations(bot, true);
  const issues = items.filter(broken);
  if (!issues.length) return null;
  return (
    <>
      <h5>Needs attention</h5>
      <div className="block">
        {issues.map((i) => (
          <button key={i.id} className="entry" onClick={open}>
            <ConnectorLogo provider={i.provider} url={i.url} />
            <span>
              {title(i)}
              <small>{i.issue ?? i.status}</small>
            </span>
            <ChevronRight />
          </button>
        ))}
      </div>
    </>
  );
}
type Grant = Item & { conversation: string };
type Target = {
  bot: string;
  provider: Provider;
  url: string;
  grant?: string;
  allBots?: boolean;
};
const signature = (item: Item) =>
  JSON.stringify([
    item.provider,
    item.url,
    item.tool,
    item.pin,
    item.account_alias ?? "",
  ]);
function groupGrants(items: Grant[]) {
  const groups = new Map<string, Grant[]>();
  for (const item of items) {
    const key = signature(item);
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  }
  return [...groups.values()];
}
export function Integrations({
  lookup = "",
  initial,
  bots,
  add,
  onDetail,
  useSkill,
}: {
  lookup?: string;
  initial: string;
  bots: Record<string, Bot>;
  add?: (value: string) => void;
  onDetail: (detail: boolean) => void;
  // Puts a skill of the open bot into its message box.
  useSkill?: (skill: Skill) => void;
}) {
  const [target, select] = useState<Target>();
  // What brought them here: words to search for, all apps or “app:gmail”.
  const start =
    lookup === "connected-apps"
      ? "all"
      : (/^app:(\w+)$/.exec(lookup)?.[1] ?? "");
  const [panel, choose] = useState(start);
  const [project, setProject] = useState<AppState | null>();
  // Whose Marketplace this is. The open chat's bot, until they pick another.
  const [chosen, pickPerson] = useState(initial);
  const person = bots[chosen] ? chosen : initial;
  const [suggested, suggest] = useState<{ bot: string; list: Suggestion[] }>();
  const linked = apps.flatMap((app) => {
    const accounts = project?.accounts.filter(
      (a) => a.app === app.id && (a.active || a.lapsed),
    );
    if (!accounts?.length) return [];
    const granted = new Set(
      project?.grants
        .filter(
          (g) =>
            bots[g.conversation] &&
            g.level !== "off" &&
            accounts.some((a) => a.id === g.account),
        )
        .map((g) => g.conversation),
    );
    return [
      {
        ...app,
        labels: accounts.map((a) => a.label),
        lapsed: accounts.map(troubled).find(Boolean),
        botIds: [...granted],
      },
    ];
  });

  function connectionStatus() {
    if (project === null) return "Couldn’t load · Retry";
    if (!project) return "Checking…";
    if (project.login) return "Finish sign-in";
    if (!project.configured) return "Set up Composio";
    if (project.expired) return "Composio needs a new sign-in";
    return `${linked.length} ${linked.length === 1 ? "app" : "apps"} · Manage`;
  }

  const [section, sectionTo] = useState("All"),
    [search, filter] = useState(start ? "" : lookup);
  const [connected, setConnected] = useState<string[]>([]);
  const [all, setAll] = useState<Grant[]>([]),
    [error, fail] = useState("");
  const [loaded, ready] = useState(false);
  const [turned, reload] = useState(0);
  const [notice, note] = useState("");
  const ids = JSON.stringify(Object.keys(bots));
  const open = !!target || !!panel;
  useEffect(() => {
    if (open) return;
    let cancelled = false;
    void appRequest(initial, "state").then(
      (data) => {
        if (!cancelled) setProject(data.accounts ? data : null);
      },
      () => {
        if (!cancelled) setProject(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open, initial]);
  useEffect(() => {
    if (open || !bots[person]) return;
    let active = true;
    // Without suggestions the page is just as useful, so it says nothing.
    api(person, { action: "recommend" }).then(
      (data) => {
        if (active) suggest({ bot: person, list: data.suggestions ?? [] });
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [open, person, turned]);
  useEffect(() => {
    onDetail(open);
  }, [open, onDetail]);
  // A part folded open on the page folds first. Then the page goes back.
  const place = useRef<HTMLDivElement>(null);
  useEscape(open, () => {
    if (folded(place.current)) return;
    const back = place.current?.querySelector<HTMLButtonElement>(".return");
    if (!back) return false;
    back.click();
  });
  useEffect(() => {
    if (open) return;
    let active = true;
    const keys: string[] = JSON.parse(ids);
    async function load() {
      const services = new Set<string>();
      const results = await Promise.allSettled(
        keys.map(async (conversation) => {
          const { items, accounts } = await api(conversation, {
            action: "list",
          });
          for (const account of accounts ?? []) {
            const entry = listed(account.url);
            if (entry) services.add(entry.name);
          }
          return items.map((item: Item) => ({
            ...item,
            conversation,
          })) as Grant[];
        }),
      );
      if (!active) return;
      ready(true);
      setConnected([...services]);
      setAll(
        results.flatMap((result) =>
          result.status === "fulfilled" ? result.value : [],
        ),
      );
      fail(
        results.some((result) => result.status === "rejected")
          ? "Some bots could not be checked. Reopen Marketplace to retry."
          : "",
      );
    }
    void load();
    return () => {
      active = false;
    };
  }, [open, ids, turned]);
  function begin(provider: Provider, url = "", one = false) {
    note("");
    select({
      bot: person,
      provider,
      url,
      allBots: one || listed(url)?.account ? false : undefined,
    });
  }
  function manage(group: Grant[]) {
    const grant = group.find((g) => g.conversation === person) ?? group[0];
    note("");
    select({
      bot: grant.conversation,
      provider: grant.provider,
      url: grant.url,
      grant: grant.id,
    });
  }
  const groups = groupGrants(all);
  const accessCount = new Set([
    ...all.filter((g) => g.enabled).map((g) => g.conversation),
    ...linked.flatMap((a) => a.botIds),
  ]).size;
  const icons = [
    ...linked.map((a) => ({
      key: a.id,
      logo: <Mark name={a.name} />,
    })),
    ...groups.map(([g]) => ({
      key: signature(g),
      logo: <ConnectorLogo provider={g.provider} url={g.url} />,
    })),
  ];
  const match = (value: string) => rank({ name: "", words: value }, search) > 0;
  const managedMatches = linked.filter((app) =>
    match(
      [
        app.name,
        app.words,
        "Composio",
        ...app.labels,
        ...app.botIds.map((id) => bots[id].name),
      ].join(" "),
    ),
  );
  const installed = groups.filter((group) =>
    match(
      [
        title(group[0]),
        group[0].url,
        listed(group[0].url)?.words,
        ...group.map((g) => bots[g.conversation]?.name),
      ].join(" "),
    ),
  );
  // Everything that can be added, by the shelf it sits on.
  const managed = (name: string) => apps.some((a) => a.name === name);
  const extras = apps.filter((a) => !official.some((e) => e.name === a.name));
  const titles = (app: (typeof apps)[number]) =>
    app.actions.map((t) => t.title).join(" · ");
  const everything = [
    ...official.map((entry) => {
      const app = apps.find((a) => a.name === entry.name);
      return {
        key: entry.name,
        name: entry.name,
        about: app ? titles(app) : entry.about,
        shelf: entry.group,
        words: [
          entry.group,
          entry.words,
          entry.about,
          app?.words,
          entry.url,
          entry.account && "sign in",
        ].join(" "),
        logo: <ConnectorLogo provider="custom" url={entry.url} />,
        group: groups.find(
          (g) => g[0].provider === "custom" && g[0].url === entry.url,
        ),
        open: (one?: boolean) =>
          app ? choose(app.id) : begin("custom", entry.url, one),
      };
    }),
    ...extras.map((app) => ({
      key: app.id,
      name: app.name,
      about: titles(app),
      shelf: shelfOfApp(app),
      words: [shelfOfApp(app), app.words, "sign in"].join(" "),
      logo: <Mark name={app.name} />,
      group: undefined,
      open: () => choose(app.id),
    })),
    ...(Object.keys(catalog) as Provider[]).map((k) => ({
      key: k as string,
      name: catalog[k].name,
      about: catalog[k].detail,
      shelf: shelfOf[k],
      words: catalog[k].source,
      logo: <ConnectorLogo provider={k} url="" />,
      group:
        k === "custom" || k === "grafana"
          ? undefined
          : groups.find((g) => g[0].provider === k),
      open: (one?: boolean) => begin(k, "", one),
    })),
    {
      key: "composio",
      name: "Custom Composio MCP",
      about: "Advanced · Read-only server URL and key",
      shelf: "Advanced" as const,
      words: "managed MCP",
      logo: <ConnectorLogo provider="custom" url={managedHost} />,
      group: undefined,
      open: () => begin("custom", managedHost),
    },
  ]
    // Apps a bot can act in come before places it can only look things up.
    .sort((a, b) => Number(managed(b.name)) - Number(managed(a.name)));
  const goods = find(everything, search);
  // Only what this bot doesn't have. An account that is there already just
  // needs access.
  const fitting = (suggested?.bot === person ? suggested.list : [])
    .filter(
      ({ name }) =>
        !linked.some((a) => a.name === name && a.botIds.includes(person)),
    )
    .flatMap(({ name, why }) => {
      const good = everything.find((g) => g.name === name);
      return good ? [{ ...good, why }] : [];
    })
    .slice(0, 4);
  const suggestions = fitting.length > 0 && bots[person] && (
    <section
      className="suggestions"
      aria-label={"Suggested for " + bots[person].name}
    >
      <h4>
        Suggested for {bots[person].name}
        {section === "All" && (
          <button onClick={() => sectionTo("By bot")}>
            What it has
            <ChevronRight />
          </button>
        )}
      </h4>
      <ul>
        {fitting.map(({ key, name, why, logo, open }) => (
          <li key={key}>
            <button onClick={() => open(true)}>
              {logo}
              <span>
                <b>{name}</b>
                <small>{why}</small>
                {linked.some((a) => a.name === name) && (
                  <small>Connected. This bot has no access yet.</small>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
  const onShow = shelves
    .filter((shelf) => section === "All" || section === shelf)
    .map((shelf) => {
      const list = goods.filter((g) => g.shelf === shelf);
      const short =
        section === "All" && !search.trim() && list.length > preview + 1;
      return [
        shelf,
        short ? list.slice(0, preview) : list,
        list.length,
      ] as const;
    })
    .filter(([, list]) => list.length);
  return (
    <div className="connections" ref={place}>
      {panel ? (
        <ConnectedApps
          key={panel}
          initial={person}
          bots={bots}
          selected={panel}
          choose={choose}
          close={() => choose("")}
          direct={(name) => {
            const { url } = official.find((e) => e.name === name)!;
            const group = groups.find(
              (g) =>
                g[0].url === url && g.some((i) => i.conversation === person),
            );
            choose("");
            if (group) manage(group);
            else begin("custom", url, true);
          }}
        />
      ) : target ? (
        <Manager
          key={[
            target.bot,
            bots[target.bot].generation,
            target.grant,
            target.url,
          ].join(":")}
          target={target}
          bots={bots}
          change={select}
          exit={(message = "") => {
            note(message);
            select(undefined);
          }}
          add={target.bot === initial ? add : undefined}
        />
      ) : (
        <>
          {error && <small role="alert">{error}</small>}
          {notice && <small role="status">{notice}</small>}
          {icons.length > 0 && (
            <button
              className="installed-summary"
              onClick={() => {
                filter("");
                sectionTo("Installed");
              }}
            >
              <span>
                {icons.slice(0, 4).map((icon) => (
                  <Fragment key={icon.key}>{icon.logo}</Fragment>
                ))}
              </span>
              {icons.length} installed · {accessCount}{" "}
              {accessCount === 1 ? "bot" : "bots"} with access
              <ChevronRight />
            </button>
          )}
          {section !== "Advanced" && section !== "By bot" && (
            <button className="app-row" onClick={() => choose("all")}>
              <ConnectorLogo provider="custom" url={managedHost} />
              Connected apps
              <small>{connectionStatus()}</small>
              <ChevronRight />
            </button>
          )}
          {section !== "By bot" && (
            <label className="search">
              <Search />
              <input
                aria-label="Find integrations"
                placeholder="Find integrations"
                value={search}
                onChange={(e) => filter(e.target.value)}
              />
            </label>
          )}
          <div className="market-tabs">
            {["All", "Installed", "By bot", ...shelves].map((item) => (
              <button
                key={item}
                aria-pressed={section === item}
                onClick={() => {
                  if (item === "By bot") filter("");
                  sectionTo(item);
                }}
              >
                {item}
              </button>
            ))}
          </div>
          {section === "By bot" && bots[person] && (
            <BotShelf
              key={person}
              bot={person}
              bots={bots}
              changed={() => reload((n) => n + 1)}
              pick={pickPerson}
              plugins={all.filter((g) => g.conversation === person)}
              loaded={loaded}
              look={(g) => ({
                title: title(g),
                logo: <ConnectorLogo provider={g.provider} url={g.url} />,
                from: g.url ? host(g.url) : "On this computer",
              })}
              manage={(g) => manage([g])}
              toggle={async (g) => {
                try {
                  await api(person, {
                    action: g.enabled ? "disable" : "enable",
                    id: g.id,
                    revision: g.revision,
                    generation: bots[person].generation,
                  });
                } finally {
                  reload((n) => n + 1);
                }
              }}
              project={project}
              openApp={choose}
              browse={() => sectionTo("All")}
              suggestions={suggestions}
              useSkill={person === initial ? useSkill : undefined}
            />
          )}
          {section === "All" && !search.trim() && suggestions}
          {section === "Installed" &&
            !installed.length &&
            !managedMatches.length && (
              <small>
                {search
                  ? "No matching integrations."
                  : "No connectors installed yet."}
              </small>
            )}
          {(section === "All" || section === "Installed") &&
            (installed.length > 0 || managedMatches.length > 0) && (
              <>
                <h4>Installed</h4>
                <div className="market-grid">
                  {managedMatches.map((app) => (
                    <button
                      key={app.id}
                      className="connection"
                      onClick={() => choose(app.id)}
                    >
                      <Mark name={app.name} />
                      <span>
                        <b>{app.name}</b>
                        <small>Composio · {app.labels.join(", ")}</small>
                        <small>
                          {app.lapsed
                            ? app.lapsed
                            : app.botIds.length
                              ? app.botIds.map((id) => bots[id].name).join(", ")
                              : app.actions.some((t) => t.draft)
                                ? "No bot can read this mailbox"
                                : "No bots have access"}
                        </small>
                      </span>
                      <ChevronRight />
                    </button>
                  ))}
                  {installed.map((group) => {
                    const item = group[0];
                    const statuses = new Set(group.map((g) => g.status));
                    const summary =
                      statuses.size === 1
                        ? item.status
                        : group.some(broken)
                          ? "Needs attention"
                          : "Mixed access";
                    return (
                      <button
                        className="connection"
                        key={signature(item)}
                        onClick={() => manage(group)}
                      >
                        <ConnectorLogo
                          provider={item.provider}
                          url={item.url}
                        />
                        <span>
                          <b>{title(item)}</b>
                          <small
                            className="health"
                            data-ready={summary === "Verified"}
                          >
                            {summary}
                          </small>
                          <small>
                            {group
                              .map(
                                (g) =>
                                  bots[g.conversation]?.name +
                                  (g.enabled ? "" : " (off)"),
                              )
                              .join(", ")}
                          </small>
                        </span>
                        <ChevronRight />
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          {section !== "Installed" &&
            section !== "By bot" &&
            onShow.map(([shelf, list, total]) => (
              <div key={shelf} role="group" aria-label={shelf}>
                <h4>{shelf}</h4>
                {notes[shelf] && !search.trim() && (
                  <small className="shelf-note">{notes[shelf]}</small>
                )}
                <div className="market-grid">
                  {list.map(({ key, name, about, logo, group, open }) => (
                    <button
                      key={key}
                      className="connection"
                      onClick={() =>
                        group && !managed(name) ? manage(group) : open()
                      }
                    >
                      {logo}
                      <span>
                        {name}
                        {(connected.includes(name) ||
                          linked.some((a) => a.name === name && !a.lapsed)) && (
                          <small className="health" data-ready="true">
                            Account connected
                          </small>
                        )}
                        <small>{about}</small>
                      </span>
                      <span className="catalog-action">
                        {group || linked.some((a) => a.name === name)
                          ? "Manage"
                          : "Add"}
                      </span>
                    </button>
                  ))}
                </div>
                {total > list.length && (
                  <button className="more" onClick={() => sectionTo(shelf)}>
                    See all {total}
                    <ChevronRight />
                  </button>
                )}
              </div>
            ))}
          {section !== "Installed" &&
            section !== "By bot" &&
            !onShow.length &&
            !(
              section === "All" &&
              (installed.length || managedMatches.length)
            ) && <small>Nothing here matches “{search.trim()}”.</small>}
        </>
      )}
    </div>
  );
}
function Manager({
  target,
  bots,
  change,
  exit,
  add,
}: {
  target: Target;
  bots: Record<string, Bot>;
  change: (target: Target) => void;
  exit: (message?: string) => void;
  add?: (value: string) => void;
}) {
  const bot = target.bot,
    profile = bots[bot];
  const [credential, setCredential] = useState("");
  const [extra, include] = useState<string[]>([]);
  const allBots = target.allBots ?? true;
  const [accessRevision, reloadAccess] = useState(0);
  const { items, accounts, refresh, error, routes, redirect } = useIntegrations(
    bot,
    true,
    profile.generation,
  );
  const [page, openPage] = useState<{ url: string; opened: boolean }>(),
    [values, fill] = useState<Values>({}),
    [selected, pick] = useState(target.grant ?? ""),
    [account, labelAccount] = useState(""),
    [url, setUrl] = useState(target.url),
    [query, edit] = useState(""),
    [token, secret] = useState(""),
    [tools, found] = useState<Tool[]>([]),
    [tool, setTool] = useState(""),
    // Several actions of one service can be added together.
    [picked, tick] = useState<string[]>([]),
    [issue, fail] = useState(""),
    [result, display] = useState(""),
    [busy, setBusy] = useState(""),
    [info, note] = useState("");
  const [updating, update] = useState(false);
  const record = items.find((r) => r.id === selected);
  const provider = record?.provider ?? target.provider;
  const managed =
    provider === "custom" && managedConnection(record?.url ?? url);
  const entry =
    provider === "custom" ? listed(record?.url ?? target.url) : undefined;
  const label = record?.account_alias ?? account.trim();
  // Read as it is typed. Only an address Posse could use is ever sent.
  const address =
    provider === "custom" && !entry ? readAddress(url) : undefined;
  const server = address ? (address.url ?? "") : url.trim();
  const added = entry?.account
    ? items
        .filter((i) => i.url === entry.url && (i.account_alias ?? "") === label)
        .map((i) => i.tool)
    : [];
  const remaining = tools.filter((t) => !added.includes(t.name));
  const signed =
    !!entry?.account &&
    accounts.some((a) => a.url === entry.url && a.label === label);
  const fields = provider === "custom" ? fieldsFor(record) : undefined;
  const current = provider && catalog[provider];
  const [others, available] = useState<Access[]>([]);
  useEffect(() => {
    if (!record) return;
    let active = true;
    void api(bot, {
      action: "access",
      id: record.id,
      revision: record.revision,
    }).then(
      (data) => {
        if (active) available(data.bots);
      },
      () => {
        if (active) available([]);
      },
    );
    return () => {
      active = false;
    };
  }, [record?.id, record?.revision, accessRevision]);
  const active = tools.find((t) => t.name === tool);
  const pending = useRef(0);
  function reset() {
    openPage(undefined);
    fill({});
    pending.current++;
    update(false);
    setBusy("");
    pick("");
    labelAccount("");
    setUrl("");
    edit("");
    secret("");
    found([]);
    setTool("");
    tick([]);
    fail("");
    display("");
    note("");
  }
  async function run(action: string) {
    const n = ++pending.current;
    setBusy(action);
    fail("");
    display("");
    note("");
    try {
      if (action === "signIn") {
        const result = await api(bot, {
          action,
          url: entry?.url,
          account_alias: label,
          token: entry?.account?.method ? credential : undefined,
        });
        if (n === pending.current && !result.connected) openPage(result);
        return;
      }
      let args;
      if (action === "read" && provider === "custom") {
        try {
          args = JSON.parse(
            fields ? encode(record!, fields, values) : query || "{}",
          );
        } catch {
          throw Error("Check the JSON input before running this tool.");
        }
      }
      const adding = action === "install" || action === "add";
      const data = await api(bot, {
        action: action === "install" && entry?.account ? "installSet" : action,
        tools: tools
          .filter((t) => picked.includes(t.name))
          .map((t) => ({ tool: t.name, pin: t.fingerprint })),
        account_alias: record?.account_alias ?? account.trim(),
        allBots: adding && allBots,
        generation: profile.generation,
        id: record?.id,
        revision: record?.revision,
        provider,
        url: record && action === "signOut" ? record.url : server,
        tool,
        pin: active?.fingerprint,
        query,
        args,
        token: action === "read" || action === "inspect" ? token : undefined,
      });
      if (pending.current !== n) return;
      if (action === "inspect") {
        secret("");
        found(data.tools);
        const open = data.tools.filter((t: Tool) => !added.includes(t.name));
        const first =
          open.find((t: Tool) => t.name === entry?.prefer) ??
          open.find((t: Tool) => /search|find/.test(t.name)) ??
          open[0] ??
          data.tools[0];
        setTool(first.name);
        tick(open.length ? [first.name] : []);
      } else if (action === "read") display(data.output);
      else if (action === "signOut") note("Signed out of " + entry?.name + ".");
      else {
        const item: Item | undefined = data.items.find((i: Item) =>
          record
            ? i.id === record.id
            : (i.account_alias ?? "") === account.trim() &&
              i.provider === provider &&
              (entry?.account
                ? picked.includes(i.tool) &&
                  !data.failed?.some((f: { tool: string }) => f.tool === i.tool)
                : !(tool || entry?.tool) || i.tool === (tool || entry?.tool)) &&
              (!server ||
                i.url === new URL(server).href ||
                i.url === new URL(server).origin),
        );
        if (action === "remove") {
          exit(
            "Removed from " +
              profile.name +
              "." +
              (provider === "grafana"
                ? " Revoke the token in Grafana as well."
                : ""),
          );
          return;
        }
        if (!item)
          throw Error("Refresh Marketplace to check this installation.");
        const failed: string[] = data.skipped ?? [];
        const refused: { tool: string; error: string }[] = data.failed ?? [];
        const count = picked.length - refused.length;
        if (adding && !item.enabled)
          throw Error(
            "This connector is disabled. Open Installed to review access.",
          );
        if (
          action === "install" &&
          provider === "custom" &&
          item.pin !== tools.find((t) => t.name === item.tool)?.fingerprint
        )
          throw Error(
            "A different version is installed. Review its update before granting access.",
          );
        if (adding && !allBots) {
          for (const id of extra) {
            try {
              const response = await api(id, {
                action: entry?.account ? "installSet" : "install",
                tools: tools
                  .filter((t) => picked.includes(t.name))
                  .map((t) => ({ tool: t.name, pin: t.fingerprint })),
                generation: bots[id].generation,
                provider: item.provider,
                url: item.url,
                account_alias: item.account_alias,
                tool: item.tool,
                pin: item.pin,
              });
              if (
                response.failed?.length ||
                !response.items.some(
                  (i: Item) => signature(i) === signature(item) && i.enabled,
                )
              )
                failed.push(bots[id].name);
            } catch {
              failed.push(bots[id].name);
            }
          }
        }
        reset();
        pick(item.id);
        include([]);
        if (failed.length || refused.length)
          fail(
            [
              failed.length &&
                "Skipped " +
                  failed.join(", ") +
                  ". Check that it is supported here, or its existing access.",
              ...refused.map(
                (f) => `${readable(f.tool, entry?.name)}: ${f.error}`,
              ),
            ]
              .filter(Boolean)
              .join(" "),
          );
        note(
          action === "disable"
            ? "Access disabled."
            : action === "repair"
              ? "Configuration restored. Run a read to verify it."
              : action === "renew"
                ? "Now using the new version."
                : adding && entry
                  ? `Added ${count > 1 ? count + " actions " : ""}for ${allBots ? "all your bots" : [profile.name, ...extra.map((id) => bots[id].name).filter((name) => !failed.includes(name))].join(", ")}. Try it here, or start a chat message with “Use ${entry.name}”.`
                  : adding
                    ? allBots
                      ? "Installed for all eligible bots. New bots will inherit access."
                      : "Installed for " +
                        [
                          profile.name,
                          ...extra
                            .map((id) => bots[id].name)
                            .filter((name) => !failed.includes(name)),
                        ].join(", ") +
                        ". Run a read to verify it."
                    : "Updated for " + profile.name + ".",
        );
      }
    } catch (e) {
      if (n === pending.current) fail(message(e));
    } finally {
      if (n === pending.current) {
        setBusy("");
        secret("");
      }
      setCredential("");
      await refresh();
    }
  }
  useEffect(() => {
    if (record) {
      display("");
      secret("");
    }
  }, [record?.enabled, record?.revision]);
  // The person is in their browser now. Notice as soon as they come back.
  useEffect(() => {
    if (!page) return;
    if (signed) {
      openPage(undefined);
      fail("");
      return;
    }
    const timer = setInterval(() => void refresh(), 1500);
    const expiry = setTimeout(() => {
      openPage(undefined);
      fail("Sign-in timed out. Start again to reconnect.");
    }, 600000);
    return () => {
      clearInterval(timer);
      clearTimeout(expiry);
    };
  }, [page, signed]);
  const looked = useRef(false);
  useEffect(() => {
    if (!signed || record) looked.current = false;
    else if (!looked.current && !busy) {
      looked.current = true;
      void run("inspect");
    }
  }, [signed, record, busy]);
  const locked = !!busy || profile.generation === undefined;
  // Who may use it. For a library service this comes after using it.
  const using = record && (
    <label>
      Using as
      <select
        disabled={locked || updating}
        value={bot}
        onChange={(e) => {
          const id = e.target.value;
          const grant = others.find((r) => r.id === id);
          if (grant?.grant_id)
            change({
              bot: id,
              provider: record.provider,
              url: record.url,
              grant: grant.grant_id,
            });
        }}
      >
        <option value={bot}>{profile.name}</option>
        {others
          .filter((r) => r.grant_id && r.same_pin)
          .map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
      </select>
    </label>
  );
  const scope = record && (
    <>
      <small className="access-scope">
        Disabling or removing this integration affects only {profile.name}.
        Other bots keep their access.
      </small>
      <BotAccess
        key={record.revision}
        bot={bot}
        item={record}
        changed={() => reloadAccess((n) => n + 1)}
      />
    </>
  );
  return (
    <>
      {error && <small role="alert">{error}</small>}
      {info && <small role="status">{info}</small>}
      <button className="return" disabled={!!busy} onClick={() => exit()}>
        <ArrowLeft />
        All integrations
      </button>
      {selected && !record ? (
        <small>Checking installation…</small>
      ) : (
        current && (
          <>
            <h3 className="connector-heading">
              <ConnectorLogo provider={provider} url={record?.url ?? url} />
              {record && entry ? title(record) : (entry?.name ?? current.name)}
            </h3>
            {entry ? (
              <>
                <small>{host(entry.url)} · Read only</small>
                <p>
                  {entry.about}. Posse sends the tool inputs directly to{" "}
                  {entry.name}. Results can go to the bot’s model and appear in
                  chat.
                </p>
              </>
            ) : (
              <>
                <small>
                  {current.source} · {routeName(routes[provider!])}
                </small>
                <p>{current.detail}</p>
              </>
            )}
            {!record ? (
              <fieldset className="grant-picker">
                <legend>Bot access</legend>
                <label>
                  <input
                    type="checkbox"
                    checked={allBots}
                    disabled={!!busy}
                    onChange={(e) =>
                      change({ ...target, allBots: e.target.checked })
                    }
                  />
                  All current and future bots
                </label>
                {(!allBots || !routes[provider!]) && (
                  <>
                    <label>
                      Set up with
                      <select
                        disabled={!!busy}
                        value={bot}
                        onChange={(e) =>
                          change({ ...target, bot: e.target.value })
                        }
                      >
                        {Object.entries(bots).map(([id, b]) => (
                          <option key={id} value={id}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    {!allBots &&
                      Object.entries(bots)
                        .filter(([id]) => id !== bot)
                        .map(([id, b]) => (
                          <label key={id}>
                            <input
                              type="checkbox"
                              checked={extra.includes(id)}
                              disabled={!!busy || b.generation === undefined}
                              onChange={(e) =>
                                include(
                                  e.target.checked
                                    ? [...extra, id]
                                    : extra.filter((x) => x !== id),
                                )
                              }
                            />
                            Also allow {b.name}
                          </label>
                        ))}
                  </>
                )}
                <small>
                  {allBots
                    ? "Compatible bots get access automatically. Bots you disabled stay off."
                    : "Choose which bots can use this tool."}{" "}
                  {!entry
                    ? "Each bot may need its own sign-in."
                    : entry.account && "The bots you allow share one sign-in."}
                </small>
              </fieldset>
            ) : (
              !entry && using
            )}
            {signed && (
              <small className="account-state">
                Connected{label ? " · " + label : ""} · Signing out disconnects
                all bots using this account.
                {entry?.account?.method === "google"
                  ? " Remove access in your Google Account to revoke the project grant."
                  : entry?.account?.method === "github"
                    ? " Revoke the token separately on GitHub."
                    : ""}
              </small>
            )}
            {signed && !record && (
              <button disabled={!!busy} onClick={() => void run("signOut")}>
                Sign out
              </button>
            )}
            {record && entry?.account && (
              <button
                disabled={!!busy}
                onClick={() =>
                  change({
                    bot,
                    provider: "custom",
                    url: entry.url,
                    allBots: false,
                  })
                }
              >
                Add another action or account
              </button>
            )}
            {entry?.account && !signed && (
              <div className="service-login">
                {entry.account.method === "google" && (
                  <>
                    <small>
                      In Google Cloud, enable the {entry.name} API, configure
                      consent and add yourself as a test user if needed. Create
                      a Web application OAuth client with this redirect URI and
                      paste its downloaded JSON below.
                    </small>
                    <code>{redirect}</code>
                    <small>Requested scope · {entry.account.scope}</small>
                  </>
                )}
                {entry.account.note && <small>{entry.account.note}</small>}
                {entry.account.method && (
                  <small>
                    Posse encrypts credentials with the Mac keychain when
                    available. Otherwise they last for this session.
                  </small>
                )}
                {entry.account.method && (
                  <label>
                    {entry.account.method === "google"
                      ? "OAuth client JSON"
                      : "GitHub fine-grained token"}
                    <input
                      type="password"
                      autoComplete="off"
                      disabled={!!busy}
                      value={credential}
                      onChange={(e) => setCredential(e.target.value)}
                    />
                  </label>
                )}

                <button
                  className={page ? undefined : "white"}
                  disabled={
                    !!busy || (!!entry.account.method && !credential.trim())
                  }
                  onClick={() => void run("signIn")}
                >
                  {busy === "signIn"
                    ? "Opening…"
                    : entry.account.method === "github"
                      ? "Check token and connect"
                      : page
                        ? "Open the page again"
                        : "Sign in to " + entry.name}
                </button>
                {page && (
                  <small role="status">
                    {page.opened
                      ? `Finish signing in to ${entry.name} in your browser. This page moves on by itself.`
                      : "Open this link in your browser to sign in."}
                  </small>
                )}
                {page && !page.opened && (
                  <input
                    aria-label="Sign-in link"
                    readOnly
                    value={page.url}
                    onFocus={(e) => e.target.select()}
                  />
                )}
              </div>
            )}
            {managed && (
              <small>
                Composio routes requests to your connected services. Your tool
                inputs and results pass through Composio and its charges may
                apply. Enter your project’s MCP URL without a query string and
                use a dedicated key. Only tools marked read-only are eligible.
              </small>
            )}
            {!record && entry ? (
              <>
                {signed && busy === "inspect" && (
                  <small role="status">Looking at what it can do…</small>
                )}
                {signed && !!tools.length && (
                  <fieldset className="grant-picker tool-choice">
                    <legend>What bots can do with it</legend>
                    {remaining.length > 2 && (
                      <button
                        type="button"
                        disabled={!!busy}
                        onClick={() => {
                          const open = tools
                            .map((t) => t.name)
                            .filter((n) => !added.includes(n))
                            .slice(0, 20);
                          tick(picked.length < open.length ? open : []);
                        }}
                      >
                        {picked.length < Math.min(20, remaining.length)
                          ? remaining.length > 20
                            ? "Choose first 20"
                            : "Choose all"
                          : "Choose none"}
                      </button>
                    )}
                    {!remaining.length && (
                      <small>
                        All actions are already installed. Manage access under
                        By bot.
                      </small>
                    )}
                    {remaining.length > 20 && (
                      <small>Choose up to 20 actions at a time.</small>
                    )}
                    {tools.map((t) => (
                      <label key={t.name}>
                        <input
                          type="checkbox"
                          checked={
                            added.includes(t.name) || picked.includes(t.name)
                          }
                          disabled={
                            !!busy ||
                            added.includes(t.name) ||
                            (picked.length > 19 && !picked.includes(t.name))
                          }
                          onChange={(e) =>
                            tick(
                              e.target.checked
                                ? [...picked, t.name]
                                : picked.filter((n) => n !== t.name),
                            )
                          }
                        />
                        <span>
                          {readable(t.name, entry.name)}
                          {added.includes(t.name) && " · Added"}
                          <small>
                            {t.description.split(/(?<=\.)\s|\n/)[0]}
                          </small>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                )}
                {entry.account && !page && (
                  <details>
                    <summary>Use a second account</summary>
                    <label>
                      Account label
                      <input
                        placeholder="Work"
                        autoComplete="off"
                        disabled={!!busy}
                        maxLength={40}
                        value={account}
                        onChange={(e) => {
                          labelAccount(e.target.value);
                          found([]);
                          setTool("");
                          tick([]);
                          looked.current = false;
                        }}
                      />
                    </label>
                  </details>
                )}
                {signed && issue && (
                  <button disabled={!!busy} onClick={() => void run("inspect")}>
                    Try again
                  </button>
                )}
                <div className="actions">
                  <button disabled={!!busy} onClick={() => exit()}>
                    Cancel
                  </button>
                  <button
                    className={entry.account && !signed ? undefined : "white"}
                    disabled={
                      locked ||
                      !routes.custom ||
                      (!!entry.account && (!signed || !picked.length))
                    }
                    onClick={() => void run(entry.account ? "install" : "add")}
                  >
                    {busy === "add" || busy === "install"
                      ? "Adding…"
                      : allBots
                        ? "Add for all bots"
                        : extra.length
                          ? "Add for " + (extra.length + 1) + " bots"
                          : "Add for " + profile.name}
                  </button>
                </div>
              </>
            ) : !record || updating ? (
              <>
                {!record &&
                  (provider === "custom" || provider === "grafana") && (
                    <label>
                      Account label (optional)
                      <input
                        placeholder="Default"
                        autoComplete="off"
                        disabled={locked}
                        maxLength={40}
                        value={account}
                        onChange={(e) => {
                          labelAccount(e.target.value);
                          secret("");
                          found([]);
                          setTool("");
                        }}
                      />
                      <small>
                        Use a different label for each account. Sign in
                        separately for each bot.
                      </small>
                    </label>
                  )}
                {(provider === "custom" || provider === "grafana") && (
                  <label>
                    Server URL
                    <input
                      type={provider === "custom" ? "text" : "url"}
                      inputMode="url"
                      spellCheck={false}
                      aria-invalid={!!address?.problem || undefined}
                      aria-describedby={address ? "address-help" : undefined}
                      autoComplete="off"
                      placeholder={
                        provider === "custom"
                          ? "https://example.com/mcp"
                          : "https://your-team.grafana.net"
                      }
                      value={url}
                      onChange={(e) => {
                        secret("");
                        setUrl(e.target.value);
                        found([]);
                        setTool("");
                      }}
                      disabled={locked}
                    />
                  </label>
                )}
                {address && (
                  <div id="address-help" className="address" aria-live="polite">
                    {address.problem ? (
                      <small data-problem>{address.problem}</small>
                    ) : (
                      address.url && (
                        <small>
                          Posse will connect to <b>{address.host}</b> over
                          HTTPS.
                        </small>
                      )
                    )}
                    {address.note && <small data-problem>{address.note}</small>}
                    {address.known && (
                      <small>
                        {address.known} is in Marketplace already, with its own
                        setup.{" "}
                        <button
                          type="button"
                          className="inline"
                          disabled={!!busy}
                          onClick={() => {
                            const { url } = official.find(
                              (e) => e.name === address.known,
                            )!;
                            secret("");
                            change({
                              bot,
                              provider: "custom",
                              url,
                              allBots: false,
                            });
                            reset();
                            setUrl(url);
                          }}
                        >
                          Use {address.known}
                        </button>
                      </small>
                    )}
                  </div>
                )}
                {provider === "custom" && (
                  <>
                    <small>
                      Public HTTPS only. Do not include keys in URLs. A
                      read-only label is a publisher claim. Use servers you
                      trust.
                    </small>
                    <label>
                      {managed
                        ? "Composio API key for inspection"
                        : "Bearer token for inspection (optional)"}
                      <input
                        type="password"
                        autoComplete="off"
                        disabled={locked}
                        value={token}
                        onChange={(e) => secret(e.target.value)}
                      />
                    </label>
                    <small>
                      Only send a dedicated read token to a trusted server.
                      Enter it again on the first read.
                    </small>
                    <button
                      disabled={locked || !server || !!listed(server)}
                      onClick={() => void run("inspect")}
                    >
                      Inspect tools
                    </button>
                    {active && (
                      <>
                        <label>
                          Tool
                          <select
                            aria-label="Tool"
                            value={tool}
                            onChange={(e) => setTool(e.target.value)}
                          >
                            {tools.map((t) => (
                              <option key={t.name}>{t.name}</option>
                            ))}
                          </select>
                        </label>
                        <p>{active.description}</p>
                        <details>
                          <summary>Input schema</summary>
                          <pre>
                            {JSON.stringify(active.inputSchema, null, 2)}
                          </pre>
                        </details>
                      </>
                    )}
                  </>
                )}
                {updating && (
                  <small>
                    Replacing this connection clears its previous credential and
                    tool approval.
                  </small>
                )}
                <div className="actions">
                  <button disabled={!!busy} onClick={() => exit()}>
                    Cancel
                  </button>
                  <button
                    className="white"
                    disabled={
                      locked ||
                      !routes[provider!] ||
                      (provider === "custom" && !active) ||
                      (provider === "grafana" && !url)
                    }
                    onClick={() => void run(updating ? "update" : "install")}
                  >
                    {updating
                      ? "Update for " + profile.name
                      : allBots
                        ? "Install for all bots"
                        : extra.length
                          ? "Install for " + (extra.length + 1) + " bots"
                          : "Install for " + profile.name}
                  </button>
                </div>
              </>
            ) : (
              <>
                {(!entry ||
                  !record.enabled ||
                  record.status === "Repair needed") && (
                  <>
                    {!entry && (
                      <small>
                        {record.account_alias && record.account_alias + " · "}
                        {record.url || "Local"} · {record.tool} · {record.route}
                      </small>
                    )}
                    <div className="desk-tools">
                      <strong>{record.status}</strong>
                      <button
                        aria-label="Refresh integration"
                        onClick={() => void refresh()}
                      >
                        <RefreshCw />
                      </button>
                    </div>
                  </>
                )}
                {provider === "grafana" && (
                  <small>
                    Use a dedicated Viewer token. Credentials stay in memory
                    until restart or disconnect. Revoke the token in Grafana to
                    end provider access.
                  </small>
                )}
                {!entry && scope}
                {record.issue && !issue && record.enabled && (
                  <small role="alert">{record.issue}</small>
                )}
                {record.enabled &&
                  record.status !== "Repair needed" &&
                  !(entry && record.status === "Sign in") && (
                    <>
                      {provider === "grafana" && (
                        <label>
                          Service account token
                          <input
                            autoComplete="off"
                            type="password"
                            value={token}
                            placeholder={
                              record.status === "Sign in"
                                ? "Enter token"
                                : "Leave empty to use this session"
                            }
                            onChange={(e) => secret(e.target.value)}
                          />
                        </label>
                      )}
                      {provider === "custom" && !entry && (
                        <label>
                          {managed
                            ? "Composio API key"
                            : "Bearer token (optional)"}
                          <input
                            key={record.revision}
                            autoComplete="off"
                            type="password"
                            value={token}
                            placeholder={
                              record.authenticated
                                ? "Using this bot’s session"
                                : "Use a dedicated read token"
                            }
                            onChange={(e) => secret(e.target.value)}
                          />
                          <small>
                            Kept in memory for this bot until restart, update or
                            disable. Revoke at the provider to end access there.
                          </small>
                        </label>
                      )}
                      {fields ? (
                        <ToolFields
                          fields={fields}
                          values={values}
                          set={fill}
                          disabled={!!busy}
                        />
                      ) : provider === "custom" ? (
                        <label>
                          Tool input (JSON)
                          <textarea
                            value={query}
                            rows={3}
                            placeholder="{}"
                            onChange={(e) => edit(e.target.value)}
                          />
                        </label>
                      ) : (
                        provider !== "clock" && (
                          <label>
                            Search query
                            <input
                              value={query}
                              maxLength={200}
                              placeholder={
                                provider === "docs"
                                  ? "Responses API"
                                  : provider === "learn"
                                    ? "Azure"
                                    : "All dashboards"
                              }
                              onChange={(e) => edit(e.target.value)}
                            />
                          </label>
                        )
                      )}
                      <button
                        className="white"
                        disabled={
                          locked ||
                          record.status === "Reading" ||
                          (!!fields && !ready(fields, values)) ||
                          (record.status === "Sign in" && !token)
                        }
                        onClick={() => void run("read")}
                      >
                        {busy === "read"
                          ? "Reading…"
                          : provider === "clock"
                            ? "Read time"
                            : provider === "custom"
                              ? entry
                                ? "Try it"
                                : "Run once"
                              : provider === "learn"
                                ? "Search Microsoft Learn"
                                : provider === "docs"
                                  ? "Search docs"
                                  : "Search dashboards"}
                      </button>
                      {result && (
                        <div className="receipt">
                          <small>
                            {entry
                              ? "From " + title(record)
                              : `Result from ${title(record)} · Review before sharing`}
                          </small>
                          <pre>{result}</pre>
                          {add && (
                            <button onClick={() => add(result)}>
                              Add to message
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )}
                {record.status === "Repair needed" && (
                  <small>
                    The local settings changed. Repair restores the approved
                    configuration and clears the saved session.
                  </small>
                )}
                {entry && (
                  <>
                    {using}
                    {scope}
                  </>
                )}
                <div className="actions">
                  {record.status === "Repair needed" && (
                    <button onClick={() => void run("repair")}>Repair</button>
                  )}
                  {signed && (
                    <button
                      disabled={locked}
                      onClick={() => void run("signOut")}
                    >
                      Sign out
                    </button>
                  )}
                  {entry ? (
                    <button disabled={locked} onClick={() => void run("renew")}>
                      Update
                    </button>
                  ) : (
                    <button
                      disabled={locked}
                      onClick={() => {
                        update(true);
                        setUrl(record.url);
                        found([]);
                        setTool("");
                        display("");
                        secret("");
                        note("");
                        fail("");
                      }}
                    >
                      Review update
                    </button>
                  )}
                  <button
                    disabled={
                      (locked && busy !== "read") ||
                      (!record.enabled && !routes[record.provider])
                    }
                    onClick={() =>
                      void run(record.enabled ? "disable" : "enable")
                    }
                  >
                    {record.enabled ? "Disable" : "Enable for " + profile.name}
                  </button>
                  <button
                    disabled={locked && busy !== "read"}
                    onClick={() => void run("remove")}
                  >
                    Remove
                  </button>
                </div>
              </>
            )}
            {issue && <small role="alert">{issue}</small>}
          </>
        )
      )}
    </>
  );
}

export function ToolTurn({
  bot,
  generation,
  identityRevision,
  draft,
  reviewId,
  choice,
  select,
  cancel,
  sent,
  manage,
}: {
  bot: string;
  generation?: number;
  identityRevision?: number;
  draft: string;
  reviewId: string;
  choice: string | null;
  select: (id: string) => void;
  cancel: () => void;
  sent: () => void;
  manage: () => void;
}) {
  const { items, error } = useIntegrations(bot, true, generation);
  const [text, edit] = useState(draft),
    [query, search] = useState(""),
    [values, fill] = useState<Values>({}),
    [busy, setBusy] = useState(false),
    [issue, fail] = useState("");
  const options = items.filter((i) => usable(i));
  const requested = draft.toLowerCase();
  const attempted = useRef("");
  useEffect(() => {
    let active = true;
    if (!choice && /\buse (?:this|that) tool\b/.test(requested))
      api(bot, { action: "previous" })
        .then((previous) => {
          if (active && previous.revision) select(previous.revision);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [bot, requested, choice]);
  const matches = options.filter(
    (i) => !!service(i) && requested.includes(service(i)!.toLowerCase()),
  );
  const destination = (i: Item) =>
    title(i) +
    ((i.provider === "custom" && !listed(i.url)) || i.provider === "grafana"
      ? " · " + new URL(i.url).hostname
      : "");
  const selected = options.find((i) => i.revision === choice);
  const match = matches.length === 1 ? matches[0].revision : undefined;
  useEffect(() => {
    if (!choice && match && attempted.current !== match) {
      attempted.current = match;
      select(match);
    }
  }, [match, choice]);
  const entry =
    selected?.provider === "custom" ? listed(selected.url) : undefined;
  const fields =
    selected?.provider === "custom" ? fieldsFor(selected) : undefined;
  const encoded = !selected
    ? ""
    : fields
      ? encode(selected, fields, values)
      : query.trim();
  const longest = selected?.provider === "custom" ? 1000 : 200;
  async function run() {
    if (!selected || busy) return;
    setBusy(true);
    try {
      const result = await fetch("/tool-turn?conversation=" + bot, {
        method: "POST",
        headers: { authorization: "Bearer " + sessionStorage.workspace },
        body: JSON.stringify({
          id: reviewId,
          review: reviewId,
          approved: true,
          generation,
          identityRevision,
          text: text.trim(),
          integration: selected.id,
          revision: selected.revision,
          query: selected.provider === "clock" ? "" : encoded,
        }),
      });
      if (!result.ok) throw Error();
      sent();
    } catch {
      fail(
        "Check chat for the result. If the account changed, reopen this request to review access.",
      );
      setBusy(false);
    }
  }
  return (
    <div className="action-card bot-options" aria-label="Review tool access">
      <small>
        Run one read with this bot’s model. This answer won’t use memory or chat
        history. The result stays in this chat.
      </small>
      {choice && !selected && options.length > 0 && (
        <small role="alert">
          This connection changed. Choose a tool again.
        </small>
      )}
      {options.length ? (
        <select
          disabled={busy}
          aria-label="Tool"
          value={selected?.revision ?? ""}
          onChange={(e) => {
            select(e.target.value);
            search("");
            fill({});
          }}
        >
          <option value="" disabled>
            Choose a tool
          </option>
          {options.map((i) => (
            <option key={i.revision} value={i.revision}>
              {destination(i)}
            </option>
          ))}
        </select>
      ) : (
        <button onClick={manage}>Manage integrations</button>
      )}
      {options.length > 0 && !selected && (
        <button onClick={manage}>Connect another tool</button>
      )}
      {selected && (
        <>
          {entry ? (
            <small>
              {entry.about}. Only what you put in the boxes goes to{" "}
              {host(entry.url)}.
            </small>
          ) : (
            <small>
              {selected.tool} · {catalog[selected.provider].detail}
            </small>
          )}
          {selected.provider === "custom" && !fields && (
            <small>
              Send JSON to {selected.url}. Only enter search inputs. These are
              stored with the run. Never include sign-in details.
            </small>
          )}
          {fields ? (
            <ToolFields
              fields={fields}
              values={values}
              set={fill}
              disabled={busy}
            />
          ) : (
            selected.provider !== "clock" && (
              <input
                disabled={busy}
                placeholder={
                  selected.provider === "custom"
                    ? '{"query":"…"}'
                    : "Search sent to this service"
                }
                value={query}
                maxLength={longest}
                onChange={(e) => search(e.target.value)}
              />
            )
          )}
          {encoded.length > longest && (
            <small>
              Shorten the search by {encoded.length - longest} characters.
            </small>
          )}
          <textarea
            disabled={busy}
            placeholder="Ask about the result"
            value={text}
            maxLength={4000}
            onChange={(e) => edit(e.target.value)}
          />
          <button
            disabled={
              busy ||
              !text.trim() ||
              text.trim().startsWith("/") ||
              (selected.provider !== "clock" &&
                (!encoded ||
                  encoded.length > longest ||
                  (!!fields && !ready(fields, values))))
            }
            onClick={() => void run()}
          >
            Run once
          </button>
        </>
      )}
      <button disabled={busy} onClick={cancel}>
        Cancel
      </button>
      {(error || issue) && <small role="alert">{issue || error}</small>}
    </div>
  );
}

type Access = {
  id: string;
  generation: number;
  name: string;
  engine: string;
  grant_id: string | null;
  revision: string | null;
  enabled: boolean;
  same_pin: boolean;
  routes: Record<Provider, string | null>;
};
function BotAccess({
  bot,
  item,
  changed,
}: {
  bot: string;
  item: Item;
  changed: () => void;
}) {
  const [rows, set] = useState<Access[]>([]),
    [busy, lock] = useState(false),
    [error, fail] = useState("");
  async function refresh(target?: Access) {
    lock(true);
    fail("");
    try {
      if (target)
        await api(target.id, {
          action: target.enabled
            ? "disable"
            : target.grant_id
              ? "enable"
              : "install",
          id: target.grant_id,
          revision: target.revision,
          generation: target.generation,
          provider: item.provider,
          url: item.url,
          account_alias: item.account_alias,
          tool: item.tool,
          pin: item.pin,
        });
      const result = await api(bot, {
        action: "access",
        id: item.id,
        revision: item.revision,
      });
      set(result.bots);
      if (target) changed();
    } catch (e) {
      fail(message(e));
    } finally {
      lock(false);
    }
  }
  return (
    <details
      className="bot-access"
      onToggle={(e) => {
        if (e.currentTarget.open) void refresh();
      }}
    >
      <summary>Manage bot access</summary>
      <small>
        Allow or revoke access without sharing credentials or chat history.
      </small>
      {rows.map((r) => (
        <div key={r.id}>
          <span>
            {r.name}
            <small>
              {routeName(r.routes[item.provider])}
              {r.grant_id && !r.same_pin ? " · Different tool version" : ""}
            </small>
          </span>
          <button
            disabled={
              busy ||
              (!!r.grant_id && !r.same_pin) ||
              (!r.enabled && !r.routes[item.provider])
            }
            onClick={() => void refresh(r)}
          >
            {r.enabled ? "Disable for " : "Allow for "}
            {r.name}
          </button>
        </div>
      ))}
      {error && <small role="alert">{error}</small>}
    </details>
  );
}
