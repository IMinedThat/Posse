import { pool, transaction } from "./database.ts";
import { ConnectionError, NotApproved } from "./native.ts";
import type { Going } from "./inference.ts";
import type { App } from "./app-actions.ts";
import { randomUUID } from "node:crypto";
import { Approvals } from "./composio-api.ts";
import {
  isPart,
  modes,
  neverProblem,
  partRule,
  parts,
  type Mode,
  type PartName,
  type Policy,
  type PolicyView,
  type Result,
} from "./permission-rules.ts";

// The tables behind permission-rules.ts. Only what the person presses in the
// window changes them. No tool of a bot does.
export const approvals = new Approvals();
// The vault is encrypted and not in the database, so it brings its own way to end
// access. See personal-vault-live.ts.
export const vaultAccess = {
  // Takes back every entry, also while the vault is locked. False without one.
  withdraw: async (_bot: string): Promise<boolean> => false,
  // Ends what is on its way.
  cut: (_bot: string): void => {},
};
const kept = 500;
const page = 20;
export async function load(bot: string): Promise<Policy> {
  const { rows } = await pool.query(
    `SELECT coalesce((SELECT mode FROM permission_modes WHERE conversation=$1),'usual') AS mode,
     coalesce((SELECT json_agg(json_build_object('id',id,'account',account,'subject',subject,'effect',effect,'box',box,'value',value,'expires',expires) ORDER BY created,id)
       FROM permission_rules WHERE conversation=$1 AND (expires IS NULL OR expires>now())),'[]') AS rules`,
    [bot],
  );
  return rows[0];
}
// What happened. Trouble with this never keeps an answer from counting.
export async function log(
  bot: string,
  result: Result,
  title: string,
  service = "",
) {
  await pool
    .query(
      `WITH added AS (INSERT INTO permission_log(conversation,result,service,title)
         SELECT id,$2,$3,$4 FROM conversations WHERE id=$1 RETURNING id)
       DELETE FROM permission_log WHERE conversation=$1 AND id<=(
         SELECT id FROM permission_log WHERE conversation=$1 ORDER BY id DESC OFFSET $5 LIMIT 1)`,
      [bot, result, service.slice(0, 200), title.slice(0, 200), kept - 1],
    )
    .catch(() => console.error("Permission history unavailable"));
}
export async function view(bot: string, before?: unknown): Promise<PolicyView> {
  if (before !== undefined && !/^\d{1,18}$/.test(String(before)))
    refuse("Reload the history.");
  const { rows } = await pool.query(
    `SELECT id::text,at,result,service,title FROM permission_log
     WHERE conversation=$1 AND ($2::bigint IS NULL OR id<$2) ORDER BY id DESC LIMIT $3`,
    [bot, before ?? null, page + 1],
  );
  return {
    ...(await load(bot)),
    log: rows.slice(0, page),
    more: rows.length > page,
  };
}
// Asks the person and writes down how it ended. Without anyone to ask, it is a no.
export async function ask(
  bot: string,
  { title, service, why }: { title: string; service: string; why?: string },
  signal: AbortSignal,
  asks?: Going["asks"],
) {
  if (!asks) throw new ConnectionError("This needs approval in a chat.");
  const id = randomUUID();
  const answer = approvals.wait(bot, { id, title }, signal);
  // The recorder can fail before it starts waiting.
  answer.catch(() => {});
  try {
    await asks({ ask: id, why }, answer);
    await answer;
    await log(bot, "allowed", title, service);
  } catch (e) {
    if (e instanceof NotApproved) await log(bot, e.how, title, service);
    throw e;
  } finally {
    approvals.pending.get(id)?.finish("over");
  }
}
export async function partFor(bot: string, name: PartName) {
  return partRule(await load(bot), name);
}
// Right before a bot uses a part of this computer.
export async function requirePart(bot: string, name: PartName) {
  const rule = await partFor(bot, name);
  if (rule !== "block") return rule;
  await log(bot, "blocked", parts[name].name);
  throw new ConnectionError(
    `${parts[name].name}: this is off for this bot in Settings, under Permissions.`,
  );
}
// An account that is gone takes its rules along. No account means all of them.
export const forget = (account?: string, only?: "never") =>
  pool.query(
    `DELETE FROM permission_rules WHERE account IS NOT NULL AND ($1::uuid IS NULL OR account=$1)
     AND ($2::text IS NULL OR effect=$2)`,
    [account ?? null, only ?? null],
  );

function refuse(reason: string): never {
  throw new ConnectionError(reason);
}
const gone =
  "This was changed or removed somewhere else. Check the list and try again.";
const hours = [1, 24, 168, 720];
// The app an account belongs to and what it is called, as Posse knows them.
type Known = (account: unknown) => { app: App; service: string } | undefined;
export async function change(bot: string, b: any, known: Known) {
  const setting = (title: string, service = "") =>
    log(bot, "setting", title, service);
  if (b.do === "mode") {
    const mode = b.mode as Mode;
    if (typeof b.mode !== "string" || !Object.hasOwn(modes, mode))
      refuse("Choose when this bot asks.");
    const done = await transaction(async (c) => {
      const { rowCount } = await c.query(
        "SELECT FROM conversations WHERE id=$1 AND lifecycle='active' FOR UPDATE",
        [bot],
      );
      const now =
        (
          await c.query(
            "SELECT mode FROM permission_modes WHERE conversation=$1",
            [bot],
          )
        ).rows[0]?.mode ?? "usual";
      if (!rowCount || now !== b.was) return false;
      if (mode === "usual")
        await c.query("DELETE FROM permission_modes WHERE conversation=$1", [
          bot,
        ]);
      else
        await c.query(
          "INSERT INTO permission_modes VALUES($1,$2) ON CONFLICT(conversation) DO UPDATE SET mode=$2",
          [bot, mode],
        );
      return true;
    });
    if (!done) refuse(gone);
    return setting(`Review set to “${modes[mode]}”`);
  }
  if (b.do === "part") {
    if (!isPart(b.part)) refuse("Choose one of the listed parts.");
    const { name, choices } = parts[b.part as PartName];
    if (typeof b.choice !== "string" || !Object.hasOwn(choices, b.choice))
      refuse("Posse can’t do this here. Choose one of the listed options.");
    if (b.choice === "usual")
      await pool.query(
        "DELETE FROM permission_rules WHERE conversation=$1 AND account IS NULL AND subject=$2",
        [bot, b.part],
      );
    else if (!(await insert(bot, null, b.part, b.choice))) refuse(gone);
    if (b.part === "vault" && b.choice === "block") vaultAccess.cut(bot);
    return setting(
      `${name}: ${(choices as Record<string, string>)[b.choice].toLowerCase()}`,
    );
  }
  if (b.do === "remove") {
    const { rows } = await pool.query(
      "DELETE FROM permission_rules WHERE id=$1 AND conversation=$2 AND account IS NOT NULL RETURNING account,subject",
      [/^[0-9a-f-]{36}$/.test(String(b.rule)) ? b.rule : null, bot],
    );
    if (!rows[0]) refuse(gone);
    const at = known(rows[0].account);
    return setting(
      `Rule removed for “${title(at?.app, rows[0].subject)}”`,
      at?.service,
    );
  }
  if (b.do === "revoke") {
    // Whatever waits for a yes is over too.
    for (const { bot: whose, finish } of [...approvals.pending.values()])
      if (whose === bot) finish("declined");
    await transaction(async (c) => {
      await c.query("SELECT FROM conversations WHERE id=$1 FOR UPDATE", [bot]);
      for (const table of ["app_grants", "client_grants"])
        await c.query(`DELETE FROM ${table} WHERE conversation=$1`, [bot]);
      await c.query(
        "DELETE FROM permission_rules WHERE conversation=$1 AND effect='never'",
        [bot],
      );
    });
    // The rest counts already, so trouble with this one is only reported.
    const vault = await vaultAccess.withdraw(bot).catch(() => undefined);
    await setting("App access, exceptions and app keys taken back");
    if (vault === undefined)
      refuse(
        "Apps and keys were taken back. For the vault, that couldn’t be saved. Try again.",
      );
    if (vault) await setting("All access taken back", "Vault");
    return;
  }
  if (b.do !== "add") refuse("Unknown permission.");
  const at = known(b.account);
  if (!at) refuse("This account isn’t connected anymore.");
  const action = at.app.actions.find((t) => t.slug === b.subject);
  if (!["ask", "never", "block"].includes(b.effect)) refuse("Choose a rule.");
  if (!action && !(b.subject === "*" && b.effect === "ask"))
    refuse("Choose one of the listed actions.");
  // Emails have rules of their own, and always wait for Send.
  if (action?.draft) refuse("An email always waits for you to press Send.");
  let box = null,
    value = null,
    lasts = null;
  if (b.effect === "never") {
    box = typeof b.box === "string" && b.box ? b.box : null;
    value = box && typeof b.value === "string" ? b.value.trim() : null;
    const problem = neverProblem(action!, box);
    if (problem) refuse(problem);
    if (!value || !/^[A-Za-z0-9_=-]{1,200}$/.test(value))
      refuse("Enter the exact value it counts for.");
    lasts = b.hours;
    if (!hours.includes(b.hours)) refuse("Choose how long it counts.");
  }
  if (
    !(await insert(
      bot,
      b.account,
      b.subject,
      b.effect,
      box,
      value,
      lasts,
      b.revision,
    ))
  )
    refuse(gone);
  return setting(
    `${{ ask: "Ask first", never: "Never ask", block: "Block" }[b.effect as "ask" | "block" | "never"]}: “${title(at.app, b.subject)}”`,
    at.service,
  );
}
const title = (app: App | undefined, subject: string) =>
  subject === "*"
    ? "Everything"
    : (app?.actions.find((t) => t.slug === subject)?.title ?? "an action");
// One rule for one thing. A new one takes the place of the old one.
const insert = (
  bot: string,
  account: string | null,
  subject: string,
  effect: string,
  box: string | null = null,
  value: string | null = null,
  lasts: number | null = null,
  revision?: string,
) =>
  transaction(async (c) => {
    const { rowCount } = await c.query(
      "SELECT FROM conversations WHERE id=$1 AND lifecycle='active' FOR UPDATE",
      [bot],
    );
    if (!rowCount) return false;
    if (effect === "never") {
      const current = await c.query(
        "SELECT FROM app_grants WHERE conversation=$1 AND account=$2 AND level='ask' AND revision=$3 FOR UPDATE",
        [bot, account, revision],
      );
      if (!current.rowCount)
        refuse("Check the account and choose Ask before writes first.");
      if (
        (
          await c.query(
            "SELECT FROM permission_modes WHERE conversation=$1 UNION ALL SELECT FROM permission_rules WHERE conversation=$1 AND account=$2 AND subject='*'",
            [bot, account],
          )
        ).rowCount
      )
        refuse("Review mode or an account rule requires approval.");
    }
    if (
      account &&
      (
        await c.query(
          "SELECT FROM permission_rules WHERE conversation=$1 AND account=$2 AND subject=$3 AND (expires IS NULL OR expires>now()) AND (effect<>$4 OR (box,value) IS NOT DISTINCT FROM ($5::text,$6::text))",
          [bot, account, subject, effect, box, value],
        )
      ).rowCount
    )
      refuse("Remove the existing rule for this action first.");
    // Exceptions for several places can stand side by side. Anything else about
    // the same action replaces them.
    await c.query(
      `DELETE FROM permission_rules WHERE conversation=$1 AND account IS NOT DISTINCT FROM $2 AND subject=$3
       AND NOT ($4::text IS NOT NULL AND box IS NOT NULL AND (box,value)<>($4,$5))`,
      [bot, account, subject, box, value],
    );
    await c.query(
      `INSERT INTO permission_rules(conversation,account,subject,effect,box,value,expires)
       VALUES($1,$2,$3,$4,$5,$6,now()+$7::integer*interval '1 hour')`,
      [bot, account, subject, effect, box, value, lasts],
    );
    return true;
  });
