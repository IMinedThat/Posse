import { pool } from "./database.ts";
import { ConnectionError } from "./native.ts";
import { addressProblem } from "./app-actions.ts";
import {
  canonical,
  type MailRule,
  type MailRules,
} from "./mail-permissions.ts";

// The table behind mail-permissions.ts. Only what the person presses in the
// window ends up here. No tool of a bot does.
export async function load(
  bot: string,
  account: string | null,
): Promise<MailRules> {
  const { rows } = await pool.query(
    `SELECT id,kind,address FROM mail_rules WHERE conversation=$1
     AND (account IS NULL OR account=$2) ORDER BY address`,
    [bot, account],
  );
  return {
    drafting: !rows.some((r) => r.kind === "off"),
    only: rows.some((r) => r.kind === "only"),
    rules: rows.filter((r): r is MailRule => !!r.address),
  };
}
// Bots that can't draft, for Marketplace.
export const silent = async (): Promise<string[]> =>
  (
    await pool.query("SELECT conversation FROM mail_rules WHERE kind='off'")
  ).rows.map((r) => r.conversation);
export const name = async (bot: string): Promise<string | undefined> =>
  (
    await pool.query(
      "SELECT b.name FROM conversations c JOIN bots b ON b.id=c.bot WHERE c.id=$1",
      [bot],
    )
  ).rows[0]?.name;
// A mailbox that is gone takes its rules along. No account means all of them.
export const forget = (account?: string) =>
  pool.query(
    "DELETE FROM mail_rules WHERE account IS NOT NULL AND ($1::uuid IS NULL OR account=$1)",
    [account ?? null],
  );

function refuse(reason: string): never {
  throw new ConnectionError(reason);
}
const uuid = (id: unknown) =>
  typeof id === "string" && /^[0-9a-f-]{36}$/.test(id) ? id : null;
const gone = "This rule was changed or removed somewhere else. Check the list.";
const add = async (
  bot: string,
  account: string | null,
  kind: string,
  address: string | null,
) =>
  (
    await pool.query(
      `INSERT INTO mail_rules(conversation,account,kind,address)
       SELECT id,$2,$3,$4 FROM conversations WHERE id=$1 AND lifecycle='active'
       ON CONFLICT DO NOTHING`,
      [bot, account, kind, address],
    )
  ).rowCount;
// One rule at a time. `account` is the mailbox as Posse knows it, and never what
// the window says.
export async function change(bot: string, account: string | null, b: any) {
  if (b.do === "drafting" || b.do === "only") {
    if (typeof b.on !== "boolean") refuse("Choose on or off.");
    const where = b.do === "drafting" ? null : account;
    const kind = b.do === "drafting" ? "off" : "only";
    if (kind === "only" && !account) refuse("Connect a mailbox first.");
    // Turning drafts on takes the rule away. Turning a limit on adds one.
    if (b.on === (kind === "only")) await add(bot, where, kind, null);
    else
      await pool.query(
        "DELETE FROM mail_rules WHERE conversation=$1 AND account IS NOT DISTINCT FROM $2 AND kind=$3",
        [bot, where, kind],
      );
    return;
  }
  if (!account) refuse("Connect a mailbox first.");
  if (b.do === "remove") {
    const { rowCount } = await pool.query(
      "DELETE FROM mail_rules WHERE id=$1 AND conversation=$2 AND account=$3 AND address IS NOT NULL",
      [uuid(b.rule), bot, account],
    );
    return void (rowCount || refuse(gone));
  }
  if (b.do !== "add" && b.do !== "edit") refuse("Unknown email rule.");
  if (b.kind !== "trusted" && b.kind !== "blocked")
    refuse("Choose Trusted or Blocked.");
  const problem =
    typeof b.address === "string"
      ? addressProblem(b.address)
      : "Enter one address.";
  if (problem) refuse(problem);
  const address = canonical(b.address);
  const taken = `${address} is already in the list. Change it there.`;
  if (b.do === "add") {
    if (!(await add(bot, account, b.kind, address))) refuse(taken);
    return;
  }
  const { rowCount } = await pool
    .query(
      `UPDATE mail_rules SET id=gen_random_uuid(),kind=$4,address=$5
       WHERE id=$1 AND conversation=$2 AND account=$3 AND address IS NOT NULL`,
      [uuid(b.rule), bot, account, b.kind, address],
    )
    .catch((e) => (e.code === "23505" ? refuse(taken) : Promise.reject(e)));
  if (!rowCount) refuse(gone);
}
