import { official, formFor, toolQuery } from "../controller/official.ts";
import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  ChartNoAxesCombined,
  Clock3,
  Globe,
  ChevronRight,
  RefreshCw,
  Search,
  ArrowLeft,
  Plug,
  ListChecks,
  Cloud,
  MapPin,
  Link2,
  Blocks,
  Code,
} from "lucide-react";

const managedHost = "https://mcp.composio.dev/";
function managedConnection(raw: string) {
  try {
    return new URL(raw).origin === managedHost.slice(0, -1);
  } catch {
    return false;
  }
}
const linear = official[0][1];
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
// Original glyphs for what each service does. No third-party marks.
const glyphs: Record<(typeof official)[number][0], typeof Plug> = {
  Linear: ListChecks,
  "Cloudflare Docs": Cloud,
  "AWS Knowledge": MapPin,
  "LangChain Docs": Link2,
  "MCP Docs": Blocks,
  "Svelte Docs": Code,
};
const glyphFor = (item: { provider: Provider; url: string }) => {
  const known = official.find(([, url]) => url === item.url);
  return item.provider === "custom" && known
    ? glyphs[known[0]]
    : catalog[item.provider].icon;
};
type Provider = keyof typeof catalog;
type Bot = { name: string; generation?: number };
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
};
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
const title = (item: Item) =>
  (item.provider === "custom" ? item.tool : catalog[item.provider].name) +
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
  const [error, fail] = useState("");
  const request = useRef(0);
  async function refresh() {
    const n = ++request.current;
    try {
      const b = await api(bot, { action: "list" });
      if (n === request.current) {
        setRoutes(b.capabilities);
        set(b.items);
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
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 3500);
    return () => {
      request.current++;
      clearInterval(timer);
    };
  }, [bot, active, generation]);
  return { items, refresh, error, routes };
}
export function taskAccess(items: Item[]) {
  return items
    .filter(
      (i) =>
        i.enabled &&
        i.status === "Verified" &&
        (!(i.url === linear || i.provider === "grafana") || i.authenticated),
    )
    .map((i) =>
      i.provider === "custom"
        ? (official.find(([, url]) => url === i.url)?.[0] ?? "")
        : catalog[i.provider].name,
    );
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
            <Plug />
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
}: {
  lookup?: string;
  initial: string;
  bots: Record<string, Bot>;
  add?: (value: string) => void;
  onDetail: (detail: boolean) => void;
}) {
  const [target, select] = useState<Target>();
  const [section, sectionTo] = useState("All"),
    [search, filter] = useState(lookup);
  const [all, setAll] = useState<Grant[]>([]),
    [error, fail] = useState("");
  const [notice, note] = useState("");
  const ids = JSON.stringify(Object.keys(bots));
  const open = !!target;
  useEffect(() => {
    onDetail(open);
  }, [open, onDetail]);
  useEffect(() => {
    if (!open) return;
    function back(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented)
        return;
      const backButton = document.querySelector<HTMLButtonElement>(
        ".connections .return",
      );
      if (backButton) {
        event.preventDefault();
        backButton.click();
      }
    }
    document.addEventListener("keydown", back);
    return () => document.removeEventListener("keydown", back);
  }, [open]);
  useEffect(() => {
    if (open) return;
    let active = true;
    const keys: string[] = JSON.parse(ids);
    async function load() {
      const results = await Promise.allSettled(
        keys.map(async (conversation) => {
          const { items } = await api(conversation, { action: "list" });
          return items.map((item: Item) => ({
            ...item,
            conversation,
          })) as Grant[];
        }),
      );
      if (!active) return;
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
  }, [open, ids]);
  function begin(provider: Provider, url = "") {
    note("");
    select({ bot: initial, provider, url });
  }
  function manage(group: Grant[]) {
    const grant = group.find((g) => g.conversation === initial) ?? group[0];
    note("");
    select({
      bot: grant.conversation,
      provider: grant.provider,
      url: grant.url,
      grant: grant.id,
    });
  }
  const groups = groupGrants(all);
  const accessCount = new Set(
    all.filter((g) => g.enabled).map((g) => g.conversation),
  ).size;
  const match = (value: string) =>
    value.toLowerCase().includes(search.trim().toLowerCase());
  const installed = groups.filter((group) =>
    match(
      [
        title(group[0]),
        group[0].url,
        ...group.map((g) => bots[g.conversation]?.name),
      ].join(" "),
    ),
  );
  const offerComposio =
    section !== "Official" && match("Composio optional managed MCP");
  const services = official.filter((entry) => match(entry.join(" ")));
  const shown = (Object.keys(catalog) as Provider[]).filter(
    (k) =>
      match(
        catalog[k].name + " " + catalog[k].source + " " + catalog[k].detail,
      ) &&
      (section === "All" ||
        (section === "Official"
          ? catalog[k].source.startsWith("Official")
          : k === "clock" || k === "custom")),
  );
  return (
    <div className="connections">
      {target ? (
        <Manager
          key={
            target.bot + ":" + bots[target.bot].generation + ":" + target.grant
          }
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
          {groups.length > 0 && (
            <button
              className="installed-summary"
              onClick={() => {
                filter("");
                sectionTo("Installed");
              }}
            >
              <span>
                {groups.slice(0, 4).map((g) => {
                  const Icon = glyphFor(g[0]);
                  return <Icon key={signature(g[0])} />;
                })}
              </span>
              {groups.length} installed · {accessCount}{" "}
              {accessCount === 1 ? "bot" : "bots"} with access
              <ChevronRight />
            </button>
          )}
          <label className="search">
            <Search />
            <input
              placeholder="Find integrations"
              value={search}
              onChange={(e) => filter(e.target.value)}
            />
          </label>
          <div className="market-tabs">
            {["All", "Installed", "Official", "Local & custom"].map((item) => (
              <button
                key={item}
                aria-pressed={section === item}
                onClick={() => sectionTo(item)}
              >
                {item}
              </button>
            ))}
          </div>
          {section === "Installed" && !installed.length && (
            <small>
              {search
                ? "No matching integrations."
                : "No connectors installed yet."}
            </small>
          )}
          {(section === "All" || section === "Installed") &&
            !!installed.length && (
              <>
                <h4>Installed</h4>
                <div className="market-grid">
                  {installed.map((group) => {
                    const item = group[0];
                    const Icon = glyphFor(item);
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
                        <Icon />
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
          {section !== "Installed" && (
            <>
              <h4>Discover</h4>
              <div className="market-grid">
                {section !== "Local & custom" &&
                  services.map(([name, endpoint, description]) => {
                    const existing = groups.find(
                      (g) =>
                        g[0].provider === "custom" && g[0].url === endpoint,
                    );
                    const Icon = glyphs[name];
                    return (
                      <button
                        key={name}
                        className="connection"
                        onClick={() =>
                          existing
                            ? manage(existing)
                            : begin("custom", endpoint)
                        }
                      >
                        <Icon />
                        <span>
                          {name}
                          <small title={endpoint}>{description}</small>
                        </span>
                        <span className="catalog-action">
                          {existing ? "Manage" : "Add"}
                        </span>
                      </button>
                    );
                  })}
                {offerComposio && (
                  <button
                    className="connection"
                    onClick={() => begin("custom", managedHost)}
                  >
                    <Plug />
                    <span>
                      Composio
                      <small>
                        Optional managed connection · Bring your own account
                      </small>
                    </span>
                    <span className="catalog-action">Add</span>
                  </button>
                )}
                {shown.map((k) => {
                  const c = catalog[k],
                    Icon = c.icon;
                  const existing =
                    k !== "custom" &&
                    k !== "grafana" &&
                    groups.find((g) => g[0].provider === k);
                  return (
                    <button
                      key={k}
                      className="connection"
                      onClick={() => (existing ? manage(existing) : begin(k))}
                    >
                      <Icon />
                      <span>
                        {c.name}
                        <small title={c.source}>{c.detail}</small>
                      </span>
                      <span className="catalog-action">
                        {existing ? "Manage" : "Add"}
                      </span>
                    </button>
                  );
                })}
              </div>
              {!offerComposio &&
                !shown.length &&
                (section === "Local & custom" || !services.length) && (
                  <small>No matching catalog entries.</small>
                )}
            </>
          )}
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
  const [extra, include] = useState<string[]>([]);
  const allBots = target.allBots ?? true;
  const [accessRevision, reloadAccess] = useState(0);
  const { items, refresh, error, routes } = useIntegrations(
    bot,
    true,
    profile.generation,
  );
  const [authorization, setAuthorization] = useState(""),
    [selected, pick] = useState(target.grant ?? ""),
    [account, labelAccount] = useState(""),
    [url, setUrl] = useState(target.url),
    [query, edit] = useState(""),
    [token, secret] = useState(""),
    [tools, found] = useState<Tool[]>([]),
    [tool, setTool] = useState(""),
    [issue, fail] = useState(""),
    [result, display] = useState(""),
    [busy, setBusy] = useState(""),
    [info, note] = useState("");
  const [updating, update] = useState(false);
  const record = items.find((r) => r.id === selected);
  const provider = record?.provider ?? target.provider;
  const managed =
    provider === "custom" && managedConnection(record?.url ?? url);
  const form = formFor(record);
  const docsSearch = form?.[4] === "query";
  const listRegions = form?.[4] === "empty";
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
    setAuthorization("");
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
      if (action === "authorizeLinear") {
        const result = await api(bot, {
          action,
          account_alias: record?.account_alias ?? account.trim(),
          generation: profile.generation,
        });
        if (n === pending.current) setAuthorization(result.url);
        return;
      }
      let args;
      if (action === "read" && provider === "custom") {
        try {
          args = docsSearch
            ? { query }
            : listRegions
              ? {}
              : JSON.parse(query || "{}");
        } catch {
          throw Error("Check the JSON input before running this tool.");
        }
      }
      const data = await api(bot, {
        action,
        account_alias: record?.account_alias ?? account.trim(),
        allBots: action === "install" && allBots,
        generation: profile.generation,
        id: record?.id,
        revision: record?.revision,
        provider,
        url: url.trim(),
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
        const suggested = official.find((entry) => entry[1] === url)?.[3];
        setTool(
          data.tools.find((t: Tool) => t.name === suggested)?.name ??
            data.tools[0].name,
        );
      } else if (action === "read") display(data.output);
      else {
        const item: Item | undefined = data.items.find((i: Item) =>
          record
            ? i.id === record.id
            : (i.account_alias ?? "") === account.trim() &&
              i.provider === provider &&
              (!tool || i.tool === tool) &&
              (!url ||
                i.url === new URL(url.trim()).href ||
                i.url === new URL(url.trim()).origin),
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
        if (action === "install" && !item.enabled)
          throw Error(
            "This connector is disabled. Open Installed to review access.",
          );
        if (
          action === "install" &&
          provider === "custom" &&
          item.pin !== active?.fingerprint
        )
          throw Error(
            "A different version is installed. Review its update before granting access.",
          );
        if (action === "install" && !allBots) {
          for (const id of extra) {
            try {
              const response = await api(id, {
                action: "install",
                generation: bots[id].generation,
                provider: item.provider,
                url: item.url,
                account_alias: item.account_alias,
                tool: item.tool,
                pin: item.pin,
              });
              if (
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
        if (failed.length)
          fail(
            "Skipped " +
              failed.join(", ") +
              ". Check that it is supported here, or its existing access.",
          );
        note(
          action === "disable"
            ? "Access disabled."
            : action === "repair"
              ? "Configuration restored. Run a read to verify it."
              : action === "install"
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
      await refresh();
    }
  }
  useEffect(() => {
    if (record) {
      display("");
      secret("");
    }
  }, [record?.enabled, record?.revision]);
  const locked = !!busy || profile.generation === undefined;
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
            <h3>
              {official.find(
                ([, endpoint]) => endpoint === (record?.url ?? url),
              )?.[0] ?? current.name}
            </h3>
            <small>
              {current.source} · {routeName(routes[provider!])}
            </small>
            <p>{current.detail}</p>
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
                  Each bot may need its own sign-in.
                </small>
              </fieldset>
            ) : (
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
            )}
            {(updating ? url : (record?.url ?? url)) === linear && (
              <>
                <small>
                  Linear · Read only. Authorize this bot, then inspect and run
                  one read within five minutes.
                </small>
                <button
                  disabled={locked}
                  onClick={() => void run("authorizeLinear")}
                >
                  Connect Linear
                </button>
                {authorization && (
                  <>
                    <a href={authorization} target="_blank" rel="noreferrer">
                      Continue to Linear
                    </a>
                    <details>
                      <summary>Open in another browser</summary>
                      <input
                        aria-label="Linear authorization link"
                        readOnly
                        value={authorization}
                        onFocus={(e) => e.target.select()}
                      />
                    </details>
                  </>
                )}
              </>
            )}
            {managed && (
              <small>
                Composio routes requests to your connected services. Your tool
                inputs and results pass through Composio and its charges may
                apply. Enter your project’s MCP URL without a query string and
                use a dedicated key. Only tools marked read-only are eligible.
              </small>
            )}
            {!record || updating ? (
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
                          setAuthorization("");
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
                      type="url"
                      autoComplete="off"
                      placeholder={
                        provider === "custom"
                          ? "https://example.com/mcp"
                          : "https://your-team.grafana.net"
                      }
                      value={url}
                      onChange={(e) => {
                        secret("");
                        setAuthorization("");
                        setUrl(e.target.value);
                        found([]);
                        setTool("");
                      }}
                      disabled={locked}
                    />
                  </label>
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
                      disabled={locked || !url}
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
                <small>
                  {record.account_alias && record.account_alias + " · "}
                  {record.url || "Local"} · {record.tool} · {record.route}
                </small>
                <div className="desk-tools">
                  <strong>{record.status}</strong>
                  <button
                    aria-label="Refresh integration"
                    onClick={() => void refresh()}
                  >
                    <RefreshCw />
                  </button>
                </div>
                {provider === "grafana" && (
                  <small>
                    Use a dedicated Viewer token. Credentials stay in memory
                    until restart or disconnect. Revoke the token in Grafana to
                    end provider access.
                  </small>
                )}
                <small className="access-scope">
                  Disabling or removing this integration affects only{" "}
                  {profile.name}. Other bots keep their access.
                </small>
                <BotAccess
                  key={record.revision}
                  bot={bot}
                  item={record}
                  changed={() => reloadAccess((n) => n + 1)}
                />
                {record.issue && !issue && record.enabled && (
                  <small role="alert">{record.issue}</small>
                )}
                {record.enabled && record.status !== "Repair needed" && (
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
                    {provider === "custom" && (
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
                    {docsSearch ? (
                      <label>
                        Search {form?.[0]}
                        <input
                          value={query}
                          maxLength={200}
                          onChange={(e) => edit(e.target.value)}
                        />
                      </label>
                    ) : listRegions ? (
                      <small>
                        {form?.[2]}. No input is sent from this chat.
                      </small>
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
                        (docsSearch && !query.trim()) ||
                        (record.status === "Sign in" && !token)
                      }
                      onClick={() => void run("read")}
                    >
                      {busy === "read"
                        ? "Reading…"
                        : provider === "clock"
                          ? "Read time"
                          : provider === "custom"
                            ? "Run once"
                            : provider === "learn"
                              ? "Search Microsoft Learn"
                              : provider === "docs"
                                ? "Search docs"
                                : "Search dashboards"}
                    </button>
                    {result && (
                      <div className="receipt">
                        <small>
                          Result from {title(record)} · Review before sharing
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
                <div className="actions">
                  {record.status === "Repair needed" && (
                    <button onClick={() => void run("repair")}>Repair</button>
                  )}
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
    [busy, setBusy] = useState(false),
    [issue, fail] = useState("");
  const options = items.filter(
    (i) =>
      i.enabled &&
      (i.provider !== "custom" || i.status === "Verified") &&
      ["Ready to check", "Verified"].includes(i.status),
  );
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
    (i) =>
      requested.includes(catalog[i.provider].name.toLowerCase()) ||
      (i.provider === "custom" &&
        official.some(
          ([label, url]) =>
            i.url === url && requested.includes(label.toLowerCase()),
        )),
  );
  const destination = (i: Item) =>
    title(i) +
    (i.provider === "custom" || i.provider === "grafana"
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
  const guided = formFor(selected);
  const encoded = selected ? toolQuery(selected, query) : "";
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
        Run one read with this bot’s local model. This answer won’t use memory
        or chat history. The result stays in this chat.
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
          <small>
            {selected.tool} · {catalog[selected.provider].detail}
          </small>
          {guided && (
            <small>
              {guided[2]} · {new URL(guided[1]).hostname}
            </small>
          )}
          {selected.provider === "custom" && !guided && (
            <small>
              Send JSON to {selected.url}. Only enter search inputs. These are
              stored with the run. Never include sign-in details.
            </small>
          )}
          {selected.provider !== "clock" && guided?.[4] !== "empty" && (
            <input
              disabled={busy}
              placeholder={
                selected.provider === "custom" && !guided
                  ? '{"query":"…"}'
                  : "Search sent to this service"
              }
              value={query}
              maxLength={200}
              onChange={(e) => search(e.target.value)}
            />
          )}
          {encoded.length > 200 && (
            <small>
              Shorten the search by {encoded.length - 200} characters.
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
                  encoded.length > 200 ||
                  (guided?.[4] === "query" && !query.trim())))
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
