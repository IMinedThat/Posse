import { connectedApps } from "./connected-apps.ts";
import { session, forget, remember, tokenFor } from "./tool-session.ts";
import type { PoolClient } from "pg";
import {
  accounts,
  accountToken,
  beginSignIn,
  expireAccount,
  loadAccounts,
  signedIn,
  signOut,
} from "./signin.ts";
import { listed, official } from "./official.ts";
import { suggest } from "./connector-suggest.ts";
import { tidy } from "./tool-form.ts";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  readdirSync,
} from "node:fs";
import { resolve } from "node:path";
import { pool, transaction } from "./database.ts";
import { root } from "./workspace.ts";
import { config, type Binding } from "../lab/connectors.ts";
import { binary as installed } from "./cli.ts";
import {
  nativeEngine,
  managedRead,
  capabilities as routesFor,
} from "./managed.ts";
import { openPage } from "./pages.ts";
import { nativeRead, ConnectionError, digest, Unreachable } from "./native.ts";
import { inspect, endpoint, guarded, AccessError } from "./remote.ts";

type Row = {
  id: string;
  conversation: string;
  account_alias: string;
  generation: number;
  engine: string;
  provider: "learn" | "docs" | "clock" | "grafana" | "custom";
  url: string;
  tool: string;
  pin: string;
  revision: string;
  enabled: boolean;
  schema_hash: string | null;
  issue: string | null;
  checked: string | null;
  inputs: object | null;
};
// Signing in belongs to an account, not to one bot. Which bots may use the
// account is still decided bot by bot.
const loginOf = (row: Pick<Row, "revision" | "url" | "account_alias">) =>
  session(row.revision) ?? signedIn(row.url, row.account_alias);
export async function currentLogin(
  c: Pick<PoolClient, "query">,
  revision: string,
) {
  const { rows } = await c.query<Row>(
    "SELECT revision,url,account_alias FROM integrations WHERE revision=$1",
    [revision],
  );
  return rows[0] ? loginOf(rows[0]) : null;
}
// Services from the library are checked on every use, so a bot can use one
// before its first reading.
export const usable = `(provider IN ('clock','docs','learn','grafana') OR (provider='custom' AND ((checked IS NOT NULL AND issue IS NULL) OR url IN (${official.map((entry) => "'" + entry.url + "'").join(",")}))))`;

const running = new Map<string, AbortController>();
const binary = resolve(".lab/providers/mcp-grafana");
const checksum =
  "2b447574fa1b8cbacc10eefe7a7615dc9bc4d0e596e2ae22c6aca00582b03b1c";
function capabilities(engine: string) {
  const routes = routesFor(engine);
  if (!existsSync(binary)) routes.grafana = null;
  if (nativeEngine(engine) && !installed(engine))
    return {
      clock: null,
      docs: null,
      learn: null,
      grafana: null,
      custom: null,
    };
  return routes;
}
const stale =
  "This connection changed. Refresh integrations before trying again.";
const file = (row: Row) =>
  root +
  "/integration-" +
  row.id +
  "-" +
  row.revision +
  (row.engine === "codex"
    ? ".toml"
    : row.engine === "hermes"
      ? ".yaml"
      : ".json");
function binding(row: Row, token = ""): Binding {
  switch (row.provider) {
    case "learn":
      return { learn: true };
    case "docs":
      return { official: true };
    case "clock":
      return { clock: true };
    case "grafana":
      return { grafana: row.url, binary, token };
    case "custom":
      return { url: "http://127.0.0.1:1/mcp", token: "" };
  }
}
function template(row: Row) {
  if (!nativeEngine(row.engine))
    return JSON.stringify({
      engine: row.engine,
      provider: row.provider,
      url: row.url,
      tool: row.tool,
      pin: row.pin,
    });
  return config(row.engine, "http://127.0.0.1:1/v1", binding(row));
}
function stage(row: Row) {
  const name = file(row),
    tmp = name + ".tmp";
  writeFileSync(tmp, template(row), { mode: 0o600, flag: "wx" });
  renameSync(tmp, name);
}
function observed(row: Row) {
  try {
    return readFileSync(file(row), "utf8") === template(row);
  } catch {
    return false;
  }
}
export function retire(rows: Row[]) {
  for (const row of rows) {
    forget(row.revision);
    running.get(row.id)?.abort();
    rmSync(file(row), { force: true });
  }
}
export async function recoverConnections() {
  await loadAccounts();
  const rows: Row[] = (
    await pool.query("SELECT * FROM integrations WHERE enabled")
  ).rows;
  const valid = new Set(rows.map(file));
  for (const name of readdirSync(root))
    if (
      /^integration-[0-9a-f-]{73}\.(toml|yaml|json)(\.tmp)?$/.test(name) &&
      !valid.has(root + "/" + name)
    )
      rmSync(root + "/" + name, { force: true });
}
function description(row: Row) {
  const status = !row.enabled
    ? "Disabled"
    : !observed(row)
      ? "Repair needed"
      : running.has(row.id)
        ? "Reading"
        : (row.provider === "grafana" ||
              (row.provider === "custom" && listed(row.url)?.account)) &&
            !loginOf(row)
          ? "Sign in"
          : row.issue
            ? "Check failed"
            : row.checked
              ? "Verified"
              : "Ready to check";
  return {
    ...row,
    status,
    route: capabilities(row.engine)[row.provider],
    authenticated: !!loginOf(row),
  };
}
export class Denied extends Error {}
function alias(value: unknown) {
  if (value === undefined || value === "") return "";
  check(
    typeof value === "string" &&
      /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u.test(value),
    "Choose a short account label without secrets.",
  );
  return value.trim();
}
function check(value: unknown, message: string): asserts value {
  if (!value) throw new ConnectionError(message);
}
function target(provider: string, url: string) {
  if (provider === "custom") return endpoint(url).href;
  if (provider === "learn") return "https://learn.microsoft.com/api/mcp";
  if (provider === "docs") return "https://developers.openai.com/mcp";
  if (provider === "clock") return "";
  check(
    provider === "grafana" &&
      typeof url === "string" &&
      (/^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}\/?$/.test(url) ||
        /^https:\/\/[a-z0-9-]+\.grafana\.net\/?$/.test(url)),
    "Enter your Grafana Cloud origin or a local Grafana address on 127.0.0.1 with a port.",
  );
  return new URL(url).origin;
}

type Destination = {
  id: string;
  engine: string;
  generation: number;
  name: string;
};
type Definition = Pick<
  Row,
  "provider" | "url" | "tool" | "pin" | "account_alias" | "inputs"
>;
// Renew the sign-in on the next try, and say what to do if that fails too.
function refused(url: string, label: string) {
  expireAccount(url, label);
  return new ConnectionError(
    `${listed(url)?.name ?? "This service"} didn’t accept the sign-in. Try once more, or sign out and in again.`,
  );
}
// What each inspected tool accepts, so its boxes can be drawn later.
const shapes = new Map<string, object>();
// A selection must come from the same signed-in account's read-only list.
const inspected = new Map<string, Map<string, string>>();
async function offered(url: string, label: string, token?: string) {
  const own = token
    ? undefined
    : await accountToken(target("custom", url), label);
  const accountBefore = signedIn(url, label);
  const { tools } = await inspect(
    url,
    AbortSignal.timeout(25000),
    token || own,
  ).catch((e) => {
    throw own && e instanceof AccessError ? refused(url, label) : e;
  });
  if (shapes.size > 400) shapes.clear();
  for (const tool of tools) shapes.set(tool.fingerprint, tool.inputSchema);
  const login = signedIn(url, label);
  if (login && login === accountBefore && own) {
    if (inspected.size >= 100) inspected.clear();
    inspected.set(
      JSON.stringify([url, label, login]),
      new Map(tools.map((t) => [t.name, t.fingerprint])),
    );
  }
  return tools.map(({ former, ...tool }) => tool);
}

// Copy only the tool definition. Each destination receives a fresh identity,
// revision and engine config. Never overwrite an existing grant or denial.
async function installDefinition(
  c: PoolClient,
  bot: Destination,
  definition: Definition,
  allBots: boolean,
) {
  const { provider, url, tool, pin } = definition;
  const result = await c.query<Row>(
    `INSERT INTO integrations(id,conversation,generation,engine,provider,url,tool,pin,revision,workspace_default,account_alias,inputs)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING RETURNING *`,
    [
      randomUUID(),
      bot.id,
      bot.generation,
      bot.engine,
      provider,
      url,
      tool,
      pin,
      randomUUID(),
      allBots,
      definition.account_alias,
      definition.inputs && JSON.stringify(definition.inputs),
    ],
  );
  if (result.rows[0]) {
    stage(result.rows[0]);
    return true;
  }
  const existing = await c.query(
    "SELECT enabled,pin FROM integrations WHERE conversation=$1 AND provider=$2 AND url=$3 AND tool=$4 AND account_alias=$5",
    [bot.id, provider, url, tool, definition.account_alias],
  );
  return existing.rows[0]?.enabled && existing.rows[0].pin === pin;
}

export async function inheritConnectors(c: PoolClient, id: string) {
  // Serialize with workspace installs so a concurrent new bot cannot be missed.
  await c.query("SELECT pg_advisory_xact_lock(43725110)");
  const bot = (
    await c.query<Destination>(
      "SELECT c.id,c.generation,b.engine,b.name FROM conversations c JOIN bots b ON c.bot=b.id WHERE c.id=$1",
      [id],
    )
  ).rows[0];
  const routes = capabilities(bot.engine);
  const defaults = await c.query<Definition>(
    `SELECT DISTINCT provider,url,tool,pin,account_alias,inputs FROM integrations
 WHERE enabled AND workspace_default ORDER BY provider,url,tool,pin`,
  );
  for (const definition of defaults.rows) {
    if (routes[definition.provider])
      await installDefinition(c, bot, definition, true);
  }
}

// A publisher can change its tool. This moves every bot that has it to the
// version the person just looked at, and nobody else.
async function renew(bot: string, b: any) {
  const row: Row = (
    await pool.query(
      "SELECT * FROM integrations WHERE conversation=$1 AND id=$2",
      [bot, b.id],
    )
  ).rows[0];
  if (!row) throw new Denied();
  check(row.revision === b.revision && row.provider === "custom", stale);
  const tool = (await offered(row.url, row.account_alias)).find(
    (t) => t.name === row.tool,
  );
  check(
    tool,
    "This service no longer offers that tool. Remove it, then add it again.",
  );
  const old = await transaction(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(43725110)");
    const { rows } = await c.query<Row>(
      "SELECT * FROM integrations WHERE provider='custom' AND url=$1 AND tool=$2 AND account_alias=$3 FOR UPDATE",
      [row.url, row.tool, row.account_alias],
    );
    check(
      rows.some((r) => r.id === row.id && r.revision === row.revision),
      stale,
    );
    for (const r of rows) {
      const next = (
        await c.query<Row>(
          "UPDATE integrations SET pin=$2,inputs=$3,revision=$4,schema_hash=NULL,checked=NULL,issue=NULL WHERE id=$1 RETURNING *",
          [
            r.id,
            tool.fingerprint,
            JSON.stringify(tool.inputSchema),
            randomUUID(),
          ],
        )
      ).rows[0];
      if (next.enabled) stage(next);
    }
    return rows;
  });
  retire(old);
}
async function change(bot: string, b: any) {
  const allBots = b.action === "install" && b.allBots === true;
  const skipped: string[] = [];
  const old = await transaction(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(43725110)");
    const profile = (
      await c.query(
        "SELECT conversations.id,generation,engine,name FROM conversations JOIN bots ON bot=bots.id WHERE conversations.id=$1 FOR UPDATE",
        [bot],
      )
    ).rows[0];
    check(profile.generation === b.generation, stale);
    if (b.action === "install" || b.action === "update") {
      const url = target(b.provider, b.url);
      check(
        capabilities(profile.engine)[b.provider as Row["provider"]],
        "This connector is unavailable. Check the engine and connector installation.",
      );
      const tool =
        b.provider === "clock"
          ? "current_time"
          : b.provider === "learn"
            ? "microsoft_docs_search"
            : b.provider === "docs"
              ? "search_openai_docs"
              : b.provider === "grafana"
                ? "search_dashboards"
                : b.tool;
      const pin = b.provider === "custom" ? b.pin : "";
      check(
        typeof tool === "string" &&
          /^[\w-]{1,60}$/.test(tool) &&
          (b.provider !== "custom" || /^[0-9a-f]{64}$/.test(pin)),
        "Inspect the server and select a read-only tool.",
      );
      if (b.action === "update") {
        const old: Row = (
          await c.query(
            "SELECT * FROM integrations WHERE conversation=$1 AND id=$2 FOR UPDATE",
            [bot, b.id],
          )
        ).rows[0];
        if (!old) throw new Denied();
        check(
          old.revision === b.revision && old.provider === b.provider,
          stale,
        );
        const next = (
          await c.query(
            "UPDATE integrations SET workspace_default=false,url=$2,tool=$3,pin=$4,revision=$5,engine=$6,generation=$7,inputs=$8,schema_hash=NULL,checked=NULL,issue=NULL,enabled=true WHERE id=$1 RETURNING *",
            [
              old.id,
              url,
              tool,
              pin,
              randomUUID(),
              profile.engine,
              profile.generation,
              shapes.has(pin) ? JSON.stringify(shapes.get(pin)) : null,
            ],
          )
        ).rows[0];
        stage(next);
        return [old];
      }
      const account_alias = alias(b.account_alias);
      check(
        !account_alias || ["custom", "grafana"].includes(b.provider),
        "Account labels require a private connection.",
      );
      const definition = {
        provider: b.provider,
        url,
        tool,
        pin,
        account_alias,
        inputs: shapes.get(pin) ?? null,
      };
      const installed = await installDefinition(
        c,
        profile,
        definition,
        allBots,
      );
      if (allBots) {
        check(
          installed,
          "This tool is disabled or has a different version. Review its existing access first.",
        );
        const others = await c.query<Destination>(
          `SELECT c.id,c.generation,b.engine,b.name FROM conversations c JOIN bots b ON c.bot=b.id WHERE c.lifecycle='active' AND c.id<>$1 ORDER BY c.id FOR UPDATE OF c`,
          [bot],
        );
        for (const other of others.rows) {
          if (
            !capabilities(other.engine)[
              definition.provider as Row["provider"]
            ] ||
            !(await installDefinition(c, other, definition, true))
          )
            skipped.push(other.name);
        }
        await c.query(
          "UPDATE integrations SET workspace_default=true WHERE enabled AND provider=$1 AND url=$2 AND tool=$3 AND pin=$4 AND account_alias=$5",
          [definition.provider, url, tool, pin, account_alias],
        );
      }
      return [];
    }
    const row: Row = (
      await c.query(
        "SELECT * FROM integrations WHERE conversation=$1 AND id=$2 FOR UPDATE",
        [bot, b.id],
      )
    ).rows[0];
    if (!row) throw new Denied();
    check(row.revision === b.revision, stale);
    if (b.action === "remove")
      await c.query("DELETE FROM integrations WHERE id=$1", [row.id]);
    else {
      const enable = b.action !== "disable";
      check(
        !enable || capabilities(profile.engine)[row.provider],
        "This connector is unavailable. Check the engine and connector installation.",
      );
      const updated = (
        await c.query(
          "UPDATE integrations SET enabled=$2,generation=$3,engine=$4,revision=$5,checked=NULL,issue=NULL,schema_hash=CASE WHEN engine=$4 THEN schema_hash ELSE NULL END WHERE id=$1 RETURNING *",
          [
            row.id,
            enable,
            profile.generation,
            enable ? profile.engine : row.engine,
            randomUUID(),
          ],
        )
      ).rows[0];
      if (enable) stage(updated);
    }
    return [row];
  });
  retire(old);
  return skipped;
}
// Several actions of one service, chosen together. Each keeps its own approval
// and can be turned off alone. One that can't be added never stops the others,
// and the answer names it.
async function installSet(bot: string, b: any) {
  const chosen = b.tools;
  check(
    b.provider === "custom" &&
      Array.isArray(chosen) &&
      chosen.length > 0 &&
      chosen.length <= 20 &&
      new Set(chosen.map((t) => t?.tool)).size === chosen.length &&
      chosen.every(
        (t) =>
          typeof t?.tool === "string" &&
          /^[\w-]{1,60}$/.test(t.tool) &&
          typeof t.pin === "string" &&
          /^[0-9a-f]{64}$/.test(t.pin),
      ),
    "Choose between 1 and 20 actions from this service.",
  );
  const url = target("custom", b.url);
  const label = alias(b.account_alias);
  const login = signedIn(url, label);
  const reviewed = inspected.get(JSON.stringify([url, label, login]));
  check(
    listed(url)?.account &&
      login &&
      chosen.every(
        (t: { tool: string; pin: string }) =>
          reviewed?.get(t.tool) === t.pin && shapes.has(t.pin),
      ),
    "Check the actions on this account again before adding them.",
  );
  const skipped = new Set<string>();
  const failed: { tool: string; error: string }[] = [];
  for (const { tool, pin } of chosen) {
    try {
      for (const name of await change(bot, {
        action: "install",
        provider: "custom",
        url,
        tool,
        pin,
        account_alias: b.account_alias,
        allBots: b.allBots === true,
        generation: b.generation,
      }))
        skipped.add(name);
      const { rowCount } = await pool.query(
        "SELECT FROM integrations WHERE conversation=$1 AND provider='custom' AND url=$2 AND tool=$3 AND pin=$4 AND account_alias=$5 AND enabled",
        [bot, url, tool, pin, alias(b.account_alias)],
      );
      check(
        rowCount,
        "This action is off or has a different version. Review it under Installed.",
      );
    } catch (e) {
      if (!(e instanceof ConnectionError)) throw e;
      failed.push({ tool, error: e.message });
    }
  }
  check(failed.length < chosen.length, failed[0]?.error);
  return { skipped: [...skipped], failed };
}
// What may be useful to this bot, from words it already has on this computer.
async function recommend(bot: string) {
  const row = (
    await pool.query(
      "SELECT b.name,b.role_label,b.instructions FROM conversations c JOIN bots b ON c.bot=b.id WHERE c.id=$1 AND c.lifecycle='active'",
      [bot],
    )
  ).rows[0];
  if (!row) throw new Denied();
  const tasks = await pool.query(
    "SELECT DISTINCT ON (id) name,steps FROM skill_versions WHERE conversation=$1 ORDER BY id,version DESC",
    [bot],
  );
  // One that is turned off was a decision. Don't bring it up again.
  const own = await pool.query<{ provider: string; url: string }>(
    "SELECT DISTINCT provider,url FROM integrations WHERE conversation=$1",
    [bot],
  );
  const built: Record<string, string> = {
    clock: "Workspace clock",
    learn: "Microsoft Learn",
    docs: "OpenAI Docs",
    grafana: "Grafana",
  };
  return suggest(
    {
      role: row.role_label + "\n" + row.name,
      instructions: row.instructions,
      tasks: tasks.rows,
    },
    own.rows.map((r) => built[r.provider] ?? listed(r.url)?.name ?? ""),
  );
}
export async function read(bot: string, b: any, parent?: AbortSignal) {
  const ac = new AbortController();
  let registered: string | undefined;
  const row: Row = await transaction(async (c) => {
    const row: Row = (
      await c.query(
        "SELECT i.* FROM integrations i JOIN conversations c ON i.conversation=c.id WHERE i.id=$1 AND i.conversation=$2 AND i.enabled AND i.generation=c.generation FOR UPDATE OF i",
        [b.id, bot],
      )
    ).rows[0];
    if (!row) throw new Denied();
    check(
      row.revision === b.revision && row.generation === b.generation,
      stale,
    );
    check(
      observed(row),
      "Configuration differs from the approved version. Choose Repair to rebuild it.",
    );
    check(
      !running.has(row.id),
      "This integration is busy. Wait or disable it.",
    );
    if (parent && (b.login ?? null) !== loginOf(row)) throw new Denied();
    running.set(row.id, ac);
    registered = row.id;
    return row;
  }).catch((error) => {
    if (registered !== undefined && running.get(registered) === ac)
      running.delete(registered);
    throw error;
  });
  const signal = AbortSignal.any([
    ac.signal,
    AbortSignal.timeout(60000),
    ...(parent ? [parent] : []),
  ]);
  let relay: Awaited<ReturnType<typeof guarded>> | undefined;
  const entry = row.provider === "custom" ? listed(row.url) : undefined;
  let own = false;
  try {
    signal.throwIfAborted();
    let token = b.token || tokenFor(row.revision);
    if (!token && entry?.account) {
      token = await accountToken(row.url, row.account_alias);
      check(token, `Sign in to ${entry.name} to continue.`);
      own = true;
    }
    signal.throwIfAborted();
    const q = typeof b.query === "string" ? b.query.trim().slice(0, 200) : "";
    let args: object = {};
    if (row.provider === "learn") args = { query: q || "Azure" };
    if (row.provider === "docs")
      args = { query: q || "Responses API", limit: 2 };
    if (row.provider === "grafana") {
      check(
        typeof token === "string" && /^[A-Za-z0-9._=-]{10,512}$/.test(token),
        "Enter a Viewer service account token for this Grafana instance.",
      );
      check(
        existsSync(binary) && digest(readFileSync(binary)) === checksum,
        "The pinned Grafana MCP binary is missing or changed. Reinstall the verified provider package.",
      );
      args = { query: q };
    }
    if (row.provider === "custom") {
      check(
        b.args && typeof b.args === "object" && !Array.isArray(b.args),
        "Enter a JSON object for this tool.",
      );
      args = b.args;
      if (nativeEngine(row.engine))
        relay = await guarded(
          row.url,
          row.tool,
          row.pin,
          b.args,
          signal,
          token,
        );
    }
    const native = !nativeEngine(row.engine)
      ? await managedRead(
          row,
          args,
          signal,
          row.provider === "custom" ? token : undefined,
        )
      : await nativeRead(
          root,
          row.engine,
          relay?.binding ?? binding(row, token),
          signal,
          relay ? "approved_read" : row.tool,
          relay ? {} : args,
          row.schema_hash ?? undefined,
          template(row),
        ).catch((e) => {
          // Prefer the service's own answer over the engine's summary of it.
          relay?.output();
          throw e;
        });
    let output = tidy(row.url, relay ? relay.output() : native.result);
    if (row.provider === "grafana") {
      if (/\[401\]|unauthorized|\[403\]/i.test(output)) {
        forget(row.revision);
        throw new ConnectionError(
          "Grafana rejected the token. Check expiry and Viewer permissions, then enter a new token.",
        );
      }
      let data;
      try {
        data = JSON.parse(output);
      } catch {}
      check(
        Array.isArray(data?.dashboards),
        "Grafana did not return dashboards. Check the server address and availability, then retry.",
      );
      output =
        data.dashboards.map((d: any) => String(d.title)).join("\n") ||
        "No matching dashboards.";
    }
    if (row.provider === "learn") {
      try {
        const results = JSON.parse(output).results;
        if (Array.isArray(results))
          output = results
            .slice(0, 5)
            .map((hit) =>
              [
                hit.title,
                hit.contentUrl,
                String(hit.content ?? "").slice(0, 500),
              ].join("\n"),
            )
            .join("\n\n");
      } catch {}
      check(
        /https:\/\/learn\.microsoft\.com\//.test(output),
        "No Microsoft Learn links returned. Try a different query.",
      );
    }
    if (row.provider === "docs") {
      check(
        /https:\/\/(developers|platform)\.openai\.com\//.test(output),
        "No documentation links returned. Try a different query or check the provider.",
      );
    }
    if (row.provider === "clock")
      check(
        /^\d{4}-\d\d-\d\dT/.test(output),
        "The clock did not return a valid result. Repair it and try again.",
      );
    if (
      row.provider === "docs" ||
      row.url === "https://developers.openai.com/mcp"
    ) {
      try {
        const data = JSON.parse(output);
        if (Array.isArray(data.hits))
          output = data.hits
            .slice(0, 5)
            .map((hit: any) =>
              [
                String(hit.title || hit.hierarchy?.lvl1 || "OpenAI Docs"),
                String(hit.content ?? "").slice(0, 500),
                hit.url ?? hit.url_without_anchor,
              ]
                .filter(Boolean)
                .join("\n"),
            )
            .join("\n\n");
      } catch {}
    }
    check(
      output,
      "The tool returned no text. Check the selected tool and inputs.",
    );
    check(
      observed(row),
      "Configuration changed. Repair this connection before retrying.",
    );
    const updated = await pool.query(
      "UPDATE integrations SET checked=now(),issue=NULL,schema_hash=$3 WHERE id=$1 AND revision=$2 AND enabled",
      [row.id, row.revision, native.schema],
    );
    if (!updated.rowCount || signal.aborted) throw new Denied();
    if ((row.provider === "grafana" || row.provider === "custom") && b.token)
      remember(row.revision, b.token);
    return { output: output.slice(0, 8000) };
  } catch (e) {
    // A model may ask for something odd. That says nothing about the
    // connection, so only a refused sign-in counts against it.
    const kept = b.byModel && !(e instanceof AccessError);
    if (row.provider === "custom" && !kept) forget(row.revision);
    if (ac.signal.aborted || e instanceof Denied) throw new Denied();
    const message =
      own && e instanceof AccessError
        ? refused(row.url, row.account_alias).message
        : e instanceof ConnectionError
          ? e.message.replace(/^This service/, entry?.name ?? "This service")
          : `${entry?.name ?? "The service"} did not respond. Check your internet connection, then try again.`;
    if (!kept)
      await pool.query(
        "UPDATE integrations SET issue=$3 WHERE id=$1 AND revision=$2",
        [row.id, row.revision, message],
      );
    // Nothing was refused if it never answered.
    throw e instanceof ConnectionError || e instanceof AccessError
      ? new ConnectionError(message)
      : new Unreachable(message);
  } finally {
    relay?.close();
    running.delete(row.id);
  }
}
// The sign-in page opens in the person's own browser, where they may already
// be signed in. The window can't open other sites.
async function signIn(b: any, origin: string) {
  const url = await beginSignIn(
    target("custom", b.url),
    alias(b.account_alias),
    origin,
    b.token,
  );
  if (!url) return { connected: true };
  const opened =
    new URL(origin).hostname === "127.0.0.1" && (await openPage(url));
  return { url, opened };
}
export async function integrations(bot: string, b: any, origin: string) {
  try {
    if (b.action === "apps")
      return { status: 200, body: await connectedApps(bot, b) };
    if (b.action === "signIn")
      return { status: 200, body: await signIn(b, origin) };
    if (b.action === "access") {
      const rows = await pool.query(
        `SELECT c.id,c.generation,b.name,b.engine,i.id AS grant_id,i.revision,i.enabled,i.pin=s.pin AS same_pin
        FROM integrations s CROSS JOIN conversations c JOIN bots b ON c.bot=b.id
        LEFT JOIN integrations i ON i.conversation=c.id AND i.provider=s.provider AND i.url=s.url AND i.tool=s.tool AND i.account_alias=s.account_alias
        WHERE c.lifecycle='active' AND s.conversation=$1 AND s.id=$2 AND s.revision=$3 AND c.id<>s.conversation ORDER BY c.position`,
        [bot, b.id, b.revision],
      );
      return {
        status: 200,
        body: {
          bots: rows.rows.map((r) => ({
            ...r,
            routes: capabilities(r.engine),
          })),
        },
      };
    }
    if (b.action === "inspect")
      return {
        status: 200,
        body: {
          tools: await offered(b.url, alias(b.account_alias), b.token),
        },
      };
    if (b.action === "signOut") {
      await signOut(target("custom", b.url), alias(b.account_alias));
      return { status: 200, body: {} };
    }
    if (b.action === "read") return { status: 200, body: await read(bot, b) };
    if (b.action === "recommend")
      return { status: 200, body: { suggestions: await recommend(bot) } };
    let skipped: string[] = [];
    let failed: { tool: string; error: string }[] = [];
    if (b.action === "add") {
      // One step for a listed service: look at it now and take its one tool.
      const entry = listed(b.url);
      check(entry?.tool, "Choose what to add from this service.");
      const tool = (await offered(entry.url, "")).find(
        (t) => t.name === entry.tool,
      );
      check(
        tool,
        `${entry.name} no longer offers this tool. Check for a Posse update.`,
      );
      skipped = await change(bot, {
        action: "install",
        provider: "custom",
        url: entry.url,
        tool: tool.name,
        pin: tool.fingerprint,
        allBots: b.allBots,
        generation: b.generation,
      });
    } else if (b.action === "installSet")
      ({ skipped, failed } = await installSet(bot, b));
    else if (b.action === "renew") await renew(bot, b);
    else if (
      ["install", "disable", "repair", "enable", "remove", "update"].includes(
        b.action,
      )
    ) {
      skipped = await change(bot, b);
    } else if (b.action === "previous") {
      const row = (
        await pool.query(
          `SELECT tool_request->>'revision' AS revision FROM runs
        WHERE conversation=$1 AND status='done' AND side_id IS NULL AND round_id IS NULL
        AND created>now()-interval '30 minutes' ORDER BY created DESC LIMIT 1`,
          [bot],
        )
      ).rows[0];
      return { status: 200, body: { revision: row?.revision ?? null } };
    } else check(b.action === "list", "Choose a supported integration action.");
    const rows: Row[] = (
      await pool.query(
        "SELECT * FROM integrations WHERE conversation=$1 ORDER BY provider,url,tool,account_alias",
        [bot],
      )
    ).rows;
    const { engine } = (
      await pool.query(
        "SELECT engine FROM bots JOIN conversations ON bot=bots.id WHERE conversations.id=$1",
        [bot],
      )
    ).rows[0];
    return {
      status: 200,
      body: {
        items: rows.map(description),
        accounts: accounts(),
        redirect: origin + "/oauth/connect",
        skipped,
        failed,
        capabilities: capabilities(engine),
      },
    };
  } catch (e) {
    return {
      status:
        e instanceof Denied ? 403 : e instanceof ConnectionError ? 409 : 400,
      body: {
        error:
          e instanceof Denied
            ? "Access denied or revoked. Check this bot’s integrations."
            : e instanceof ConnectionError
              ? e.message
              : "Could not connect. Check the server URL, availability and TLS certificate.",
      },
    };
  }
}
