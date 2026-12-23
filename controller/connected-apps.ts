import { randomUUID } from "node:crypto";
import { pool } from "./database.ts";
import { root } from "./workspace.ts";
import { sealed } from "./sealed.ts";
import { usable } from "./keychain.ts";
import { ConnectionError } from "./native.ts";
import { openPage } from "./pages.ts";
import type { Tool } from "./inference.ts";
import { apps } from "./app-catalog.ts";
import {
  field,
  levels,
  toolName,
  type AppState,
  type Grant,
  type AppAction,
} from "./app-actions.ts";
import {
  execute,
  given,
  combined,
  parameters,
  Approvals,
  active,
  link,
  validateKey,
  transport,
  personalAccounts,
  type Linked,
} from "./composio-api.ts";

import { PersonalLogin, type Credential } from "./composio-login.ts";
const login = new PersonalLogin(transport);
type Store = { key: Credential; accounts: Linked[] };
const vault = sealed<Store>(root + "/connected-apps.enc", "connected-apps");
let store: Store = { key: "", accounts: [] };
let locked = false;
const approvals = new Approvals();
export async function loadApps() {
  try {
    store = (await vault.load()) ?? store;
  } catch {
    locked = true;
  }
}
function requireThat(
  condition: unknown,
  reason = "App access changed. Reopen Marketplace.",
): asserts condition {
  if (!condition) throw new ConnectionError(reason);
}
async function save(next: Store) {
  try {
    await vault.save(next);
  } catch {
    throw new ConnectionError(
      "Could not update the encrypted app store. Check your keychain.",
    );
  }
  store = next;
}
async function state(): Promise<AppState> {
  return {
    configured: !!store.key,
    personal:
      typeof store.key === "string" ? undefined : store.key.name || "For You",
    login: login.view(),
    durable: usable(),
    accounts: store.accounts.map(({ id, label, active, app }) => ({
      id,
      label,
      active,
      app,
    })),
    grants: (
      await pool.query(
        "SELECT * FROM app_grants WHERE account=ANY($1::uuid[])",
        [store.accounts.map((a) => a.id)],
      )
    ).rows,
  };
}
const appOf = (account: Linked) => apps.find((t) => t.id === account.app)!;
const service = (a: Linked) => appOf(a).name + " · " + a.label;
const running = new Set<string>();
async function run(
  grant: Grant,
  a: Linked,
  action: AppAction,
  args: Record<string, unknown>,
  signal: AbortSignal,
  manual = false,
) {
  const bot = grant.conversation;
  const key = store.key;
  const check = async () => {
    const row = await pool.query(
      "SELECT 1 FROM app_grants g JOIN conversations c ON c.id=g.conversation WHERE g.conversation=$1 AND g.account=$2 AND g.revision=$3 AND c.lifecycle='active'",
      [bot, a.id, grant.revision],
    );
    requireThat(
      row.rowCount &&
        store.key === key &&
        store.accounts.includes(a) &&
        a.active,
    );
  };
  const approve = () =>
    approvals.wait(
      bot,
      {
        id: randomUUID(),
        service: service(a),
        title: action.title,
        fields: Object.entries(given(action, args)).map(([k, value]) => [
          field(action, k).label,
          value,
        ]),
      },
      signal,
    );
  // Reads can overlap. Changes to one account happen one at a time.
  if (action.write) {
    requireThat(
      !running.has(a.id),
      "This account is busy. Wait for the previous change.",
    );
    running.add(a.id);
  }
  try {
    return await execute(
      key,
      a,
      action,
      args,
      grant.level,
      check,
      manual ? async () => {} : approve,
      signal,
    );
  } finally {
    if (action.write) running.delete(a.id);
  }
}
// Only ordinary, owner-initiated chat turns get these tools. Each call checks
// the current grant again after approval and session creation.
export async function appTools(bot: string): Promise<Tool[]> {
  if (!store.key || locked) return [];
  const grants: Grant[] = (
    await pool.query("SELECT * FROM app_grants WHERE conversation=$1", [bot])
  ).rows;
  const usable = store.accounts.flatMap((a) => {
    const grant = grants.find((g) => g.account === a.id);
    if (!grant || !a.active) return [];
    const actions = appOf(a).actions.filter(
      (action) => !action.write || grant.level !== "read",
    );
    return [{ a, grant, actions }];
  });
  // A model may retry after a timeout or refusal. A new chat turn is
  // required to repeat the same change, even with full access.
  const attempts = new Set<string>();
  const start = (
    { a, grant }: (typeof usable)[number],
    action: AppAction,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ) => {
    if (action.write) {
      const values = given(action, args);
      const fingerprint = JSON.stringify([
        a.id,
        action.slug,
        ...Object.keys(action.fields).map((k) => values[k]),
      ]);
      requireThat(
        !attempts.has(fingerprint),
        "Already requested in this turn. Check the app before trying again.",
      );
      attempts.add(fingerprint);
    }
    return run(grant, a, action, args, signal);
  };
  const careful =
    "Changes the account. Only on the person's explicit request. Never retry automatically.";
  if (usable.reduce((n, u) => n + u.actions.length, 0) > 60)
    return usable.map((u) => {
      const { description, parameters } = combined(u.actions);
      const write = u.actions.some((action) => action.write);
      return {
        name: toolName(u.a.app.toUpperCase(), u.a.id),
        service: service(u.a),
        write,
        description: `${service(u.a)}. Choose one action and give only its fields.${write ? " For the ones that change the account: " + careful : ""}\n${description}`,
        parameters,
        async run({ action: slug, ...args }, signal) {
          const action = u.actions.find((t) => t.slug === slug);
          requireThat(action, "Choose one of the listed actions.");
          // Models often send every box. Empty ones mean nothing.
          return start(
            u,
            action,
            Object.fromEntries(
              Object.entries(args).filter(([, v]) => v !== ""),
            ),
            signal,
          );
        },
      };
    });
  return usable.flatMap((u) =>
    u.actions.map((action) => ({
      name: toolName(action.slug, u.a.id),
      service: service(u.a),
      write: action.write,
      description: `${service(u.a)}. ${action.title}. ${action.write ? careful : "Only reads."}`,
      parameters: parameters(action),
      run: async (args: Record<string, unknown>, signal: AbortSignal) =>
        start(u, action, args, signal),
    })),
  );
}
let updating = false;
export async function connectedApps(bot: string, b: any) {
  if (b.op === "review") return { review: approvals.find(bot) };
  if (b.op === "decide") {
    approvals.decide(bot, b.id, b.allow);
    return {};
  }
  requireThat(
    !locked,
    "Unlock your keychain and restart Posse to access connected apps.",
  );
  if (b.op === "state") return state();
  const a = store.accounts.find((item) => item.id === b.id);
  if (b.op === "manual") {
    requireThat(a?.active);
    const grant: Grant | undefined = (
      await pool.query(
        "SELECT * FROM app_grants WHERE conversation=$1 AND account=$2 AND revision=$3",
        [bot, a.id, b.revision],
      )
    ).rows[0];
    const action = appOf(a).actions.find((t) => t.slug === b.slug);
    requireThat(grant && action && (!action.write || b.confirmed === true));
    return {
      output: await run(
        grant,
        a,
        action,
        b.args,
        AbortSignal.timeout(60000),
        true,
      ),
    };
  }
  requireThat(!updating, "Another connection is being updated. Try again.");
  updating = true;
  try {
    if (b.op === "signin") {
      requireThat(!store.key);
      const start = await login.begin();
      return { ...(await state()), opened: await openPage(start.url) };
    } else if (b.op === "cancelLogin") {
      requireThat(typeof b.attempt === "string" && !!b.attempt);
      login.cancel(b.attempt);
    } else if (b.op === "pollLogin") {
      requireThat(!store.key && typeof b.attempt === "string");
      const personal = await login.advance(b.attempt, b.org);
      if (personal) await save({ key: personal, accounts: [] });
    } else if (b.op === "available" || b.op === "adopt") {
      const key = store.key;
      requireThat(
        typeof key !== "string" && apps.some((app) => app.id === b.app),
      );
      const choices = (await personalAccounts(key, b.app)).filter(
        (c) => !store.accounts.some((a) => a.remote === c.remote),
      );
      if (b.op === "available") return { ...(await state()), choices };
      const choice = choices.find((c) => c.remote === b.remote);
      requireThat(choice);
      let label = choice.label;
      for (
        let i = 2;
        store.accounts.some(
          (a) =>
            a.app === b.app && a.label.toLowerCase() === label.toLowerCase(),
        );
        i++
      )
        label = choice.label.slice(0, 26) + " " + i;
      await save({
        key,
        accounts: [
          ...store.accounts,
          {
            id: randomUUID(),
            app: b.app,
            user: key.user,
            remote: choice.remote,
            label,
            active: true,
          },
        ],
      });
    } else if (b.op === "dashboard") {
      requireThat(
        await openPage(
          "https://dashboard.composio.dev/~/project/settings/api-keys",
        ),
        "Open dashboard.composio.dev in your browser and go to Project Settings → API Keys.",
      );
    } else if (b.op === "key") {
      requireThat(!store.key, "Remove the current project before switching.");
      await validateKey(b.key);
      login.cancel();
      await save({ key: b.key, accounts: [] });
    } else if (b.op === "forget") {
      login.cancel();
      await save({ key: "", accounts: [] });
      await pool.query("DELETE FROM app_grants");
    } else if (b.op === "link") {
      const app = apps.find((t) => t.id === b.app);
      requireThat(
        store.key &&
          app &&
          typeof b.label === "string" &&
          /^[\p{L}\p{N} ._-]{1,32}$/u.test(b.label) &&
          b.label === b.label.trim(),
        "Choose a short account name, such as Work.",
      );
      requireThat(
        !store.accounts.some(
          (c) =>
            c.app === b.app && c.label.toLowerCase() === b.label.toLowerCase(),
        ),
        "Choose a different name for this account.",
      );
      const { account, url } = await link(store.key, app.id, b.label);
      requireThat(
        !store.accounts.some((a) => a.remote === account.remote),
        "That account is already connected.",
      );
      await save({ ...store, accounts: [...store.accounts, account] });
      return {
        ...(await state()),
        link: { id: account.id, url, opened: await openPage(url) },
      };
    } else {
      requireThat(a);
      if (b.op === "remove") {
        await save({
          ...store,
          accounts: store.accounts.filter((item) => item !== a),
        });
        await pool.query("DELETE FROM app_grants WHERE account=$1", [a.id]);
      } else if (b.op === "check") {
        const valid = await active(store.key, a);
        if (valid !== a.active) {
          await pool.query("DELETE FROM app_grants WHERE account=$1", [a.id]);
          await save({
            ...store,
            accounts: store.accounts.map((item) =>
              item === a ? { ...item, active: valid } : item,
            ),
          });
        }
      } else if (b.op === "access") {
        requireThat(
          a.active &&
            typeof b.level === "string" &&
            Object.hasOwn(levels, b.level),
        );
        const result =
          b.level === "off"
            ? await pool.query(
                "DELETE FROM app_grants WHERE conversation=$1 AND account=$2 AND revision=$3",
                [bot, a.id, b.revision],
              )
            : b.revision
              ? await pool.query(
                  "UPDATE app_grants SET level=$1,revision=$2 WHERE conversation=$3 AND account=$4 AND revision=$5",
                  [b.level, randomUUID(), bot, a.id, b.revision],
                )
              : await pool.query(
                  "INSERT INTO app_grants(conversation,account,level,revision) SELECT id,$2,$3,$4 FROM conversations WHERE id=$1 AND generation=$5 AND lifecycle='active' ON CONFLICT DO NOTHING",
                  [bot, a.id, b.level, randomUUID(), b.generation],
                );
        requireThat(result.rowCount);
      } else throw new ConnectionError("Unknown connected app action.");
    }
    return state();
  } finally {
    updating = false;
  }
}
