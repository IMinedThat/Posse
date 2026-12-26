import { usageHistory } from "./usage-history.ts";
import { desktopLogin } from "./login.ts";
import { avatars, extras } from "./preset.ts";
import { inheritConnectors } from "./integrations.ts";
import { usual } from "./adopt.ts";
import { claimMain } from "./layout.ts";
import { randomUUID } from "node:crypto";
import { transaction, pool } from "./database.ts";
import { binary, engines, standard } from "./cli.ts";
import { knowledge, editKnowledge } from "./knowledge.ts";
import {
  CatalogError,
  isCyber,
  isEffort,
  keyAuth,
  loopback,
  fitsKey,
  discover,
} from "./providers.ts";
import { credentials, vault, scope, apiKey, everyone } from "./accounts.ts";
import {
  standIn,
  chatgptModels,
  chatgptCancel,
  chatgptSignin,
  chatgptSignout,
  manageUsage,
} from "./chatgpt.ts";
import {
  claudeCancel,
  claudeModels,
  claudeSignin,
  claudeSignout,
} from "./claude.ts";
import { includedAuth } from "./providers.ts";
import { isHello } from "./hello.ts";
const valid = (s: unknown, n: number): s is string =>
  typeof s === "string" &&
  !!s.trim() &&
  s.length <= n &&
  !/[\p{Cc}\p{Cf}]/u.test(s);
const uuid = /^[a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export async function roster() {
  const { rows } = await pool.query(
    `SELECT c.id,c.generation,b.identity_revision,b.name,b.color,b.role_label,c.private_display,c.lifecycle,s.featured,s.welcomed,s.folders,s.workspace_id,s.revision AS layout_revision,b.avatar,b.engine,b.category,b.auth,b.model,b.remote_model,b.auto_model,
       latest.created,latest.preview
     FROM conversations c JOIN bots b ON c.bot=b.id CROSS JOIN roster_settings s
     LEFT JOIN LATERAL (
       SELECT r.created, CASE WHEN ${isHello} THEN left((SELECT string_agg(value,'' ORDER BY seq) FROM events WHERE run=r.id AND kind='text'),120)
         WHEN r.restricted AND r.status<>'schedule' THEN 'Inbox message'
         ELSE left(coalesce((SELECT string_agg(value,'' ORDER BY seq) FROM events
                             WHERE run=r.id AND kind='text'),r.prompt),120) END AS preview
       FROM runs r WHERE r.conversation=c.id AND r.round_id IS NULL AND r.side_id IS NULL
       ORDER BY r.created DESC,r.id DESC LIMIT 1
     ) latest ON true
     ORDER BY (s.featured=c.id) DESC,coalesce(c.placement,c.position),c.id`,
  );
  const layout =
    rows[0] ??
    (
      await pool.query(
        "SELECT revision AS layout_revision,folders,workspace_id FROM roster_settings",
      )
    ).rows[0];
  return {
    cleanupPending: (
      await pool.query(
        "SELECT EXISTS(SELECT FROM retired_files) OR EXISTS(SELECT FROM retired_profiles) OR EXISTS(SELECT FROM retired_bots) AS pending",
      )
    ).rows[0].pending,
    workspace: layout.workspace_id,
    folders: layout.folders,
    bots: rows
      .filter((b) => b.lifecycle === "active")
      .map(({ folders, workspace_id, welcomed, ...bot }) => bot),
    inactive: rows
      .filter((b) => b.lifecycle !== "active")
      .map(
        ({
          id,
          name,
          avatar,
          color,
          lifecycle,
          generation,
          identity_revision,
        }) => ({
          id,
          name,
          avatar,
          color,
          lifecycle,
          generation,
          identity_revision,
        }),
      ),
    // A paused main bot keeps the role, but it isn't in the list to show.
    featured:
      rows.find((b) => b.id === b.featured && b.lifecycle === "active")?.id ??
      null,
    welcome: rows[0]?.welcomed === false,
    revision: layout.layout_revision,
    engines: engines(),
  };
}
export async function endWelcome() {
  await pool.query("UPDATE roster_settings SET welcomed=true");
}
export async function newBot(
  input: Record<string, unknown>,
  start: (id: string) => Promise<void>,
) {
  const {
    name,
    engine = standard,
    avatar,
    color = null,
    role_label = "",
    category,
    instructions = "",
  } = input;
  if (
    (role_label !== "" && !valid(role_label, 120)) ||
    typeof instructions !== "string" ||
    instructions.length > 1200 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(instructions) ||
    !(
      color === null ||
      (typeof color === "string" && /^#[a-f0-9]{6}$/i.test(color))
    ) ||
    !valid(name, 40) ||
    typeof engine !== "string" ||
    !binary(engine) ||
    typeof avatar !== "number" ||
    !avatars.includes(avatar) ||
    !valid(category, 40) ||
    category.trim() === "Group chats"
  )
    return { status: 400 };
  let bundle;
  try {
    bundle = extras(input);
  } catch {
    return { status: 400 };
  }
  // The window names each new bot. If the answer got lost on the way, asking
  // again finds the bot that is already there.
  const id =
    typeof input.key === "string" && uuid.test(input.key)
      ? input.key.toLowerCase()
      : randomUUID();
  const made = async () =>
    !!(
      await pool.query(
        "SELECT FROM conversations WHERE id=$1 AND lifecycle='active'",
        [id],
      )
    ).rowCount;
  try {
    await transaction(async (c) => {
      await c.query(
        "INSERT INTO bots(id,name,engine,avatar,category,instructions,color,role_label) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
        [
          id,
          name.trim(),
          engine,
          avatar,
          category.trim(),
          instructions.trim(),
          color,
          role_label.trim(),
        ],
      );
      await c.query(
        "INSERT INTO conversations(id,bot,private_display) VALUES($1,$1,$1)",
        [id],
      );
      if (bundle.memory)
        await c.query("UPDATE bots SET memory=$2 WHERE id=$1", [
          id,
          bundle.memory,
        ]);
      for (const skill of bundle.skills)
        await c.query(
          "INSERT INTO skill_versions(conversation,id,version,name,steps,origin) VALUES($1,gen_random_uuid(),1,$2,$3,'Imported')",
          [id, skill.name, skill.steps],
        );
      // It answers with the plan the others use, not with a lesser model.
      const plan = await usual(c);
      if (plan)
        await c.query("UPDATE bots SET auth=$2,remote_model=$3 WHERE id=$1", [
          id,
          plan.auth,
          plan.model,
        ]);
      await inheritConnectors(c, id);
      await claimMain(c, id);
    });
  } catch (e) {
    if ((e as { code?: string }).code !== "23505") throw e;
    return (await made())
      ? { status: 201, body: { id, ...(await roster()) } }
      : { status: 422 };
  }
  await start(id);
  return { status: 201, body: { id, ...(await roster()) } };
}
export async function preferences(
  bot: string,
  input: Record<string, unknown>,
  origin = "",
): Promise<{ status: number; body?: unknown }> {
  const { op, passphrase, value, revision, category } = input;
  if (op === "desktopLogin") return desktopLogin(input.enabled);
  if (op === "answerInfo") {
    if (
      typeof input.id !== "string" ||
      !/^([a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12})$/.test(input.id)
    )
      return { status: 400 };
    const run = (
      await pool.query(
        "SELECT engine,model,selection,fixed_model,input_tokens,output_tokens,estimated_usd,auth FROM runs WHERE conversation=$1 AND id=$2 AND side_id IS NULL AND round_id IS NULL",
        [bot, input.id],
      )
    ).rows[0];
    if (!run) return { status: 404 };
    const facts = (
      await pool.query(
        `SELECT b.name,k.note,k.created,k.owner=$1 AS own,s.matches FROM recall_sources s JOIN knowledge k ON s.fact=k.id JOIN conversations c ON c.id=k.owner JOIN bots b ON b.id=c.bot WHERE s.run=$2 AND c.lifecycle='active' AND NOT k.archived AND (k.expires IS NULL OR k.expires>now()) AND (k.owner=$1 OR $1=ANY(k.recipients)) ORDER BY s.matches DESC,k.created DESC`,
        [bot, input.id],
      )
    ).rows;
    return { status: 200, body: { ...run, facts } };
  }
  if (op === "usageHistory") return usageHistory(pool, bot, input);
  if (op === "usageAlert") {
    if (
      value !== null &&
      (typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < 0.01 ||
        value > 1000000)
    )
      return { status: 400 };
    await pool.query(
      "UPDATE bots SET usage_alert=$2 FROM conversations c WHERE bots.id=c.bot AND c.id=$1",
      [bot, value],
    );
    return { status: 200 };
  }
  if (op === "receipts") {
    return {
      status: 200,
      body: (
        await pool.query(
          "SELECT resource,operation,recorded,target FROM activity_receipts WHERE conversation=$1 ORDER BY seq DESC LIMIT 100",
          [bot],
        )
      ).rows,
    };
  }
  if (op === "profileHistory") {
    const profile = (
      await pool.query(
        "SELECT profile_history FROM bots JOIN conversations c ON bots.id=c.bot WHERE c.id=$1 AND c.lifecycle='active'",
        [bot],
      )
    ).rows[0];
    return profile
      ? { status: 200, body: profile.profile_history }
      : { status: 404 };
  }
  if (op === "manifest") {
    const skills = (
      await pool.query(
        "SELECT DISTINCT ON (id) name,steps FROM skill_versions WHERE conversation=$1 ORDER BY id,version DESC LIMIT 12",
        [bot],
      )
    ).rows;
    const capabilities = (
      await pool.query(
        "SELECT DISTINCT provider FROM integrations WHERE conversation=$1 AND enabled ORDER BY provider LIMIT 32",
        [bot],
      )
    ).rows.map((r) => r.provider);
    return { status: 200, body: { skills, capabilities } };
  }
  if (op === "template") {
    const template = (
      await pool.query(
        "SELECT name,role_label,instructions,avatar,color,category,engine FROM bots JOIN conversations c ON bots.id=c.bot WHERE c.id=$1 AND c.lifecycle='active'",
        [bot],
      )
    ).rows[0];
    return template ? { status: 200, body: template } : { status: 404 };
  }
  if (op === "accounts") return { status: 200, body: await credentials(bot) };
  if (op === "list") {
    const settings = (
      await pool.query(
        "SELECT usage_alert,memory,auto_team,auto_handoff,delegation_limit,auto_model,identity_revision,auth,remote_model,input_rate,output_rate FROM bots JOIN conversations ON conversations.bot=bots.id WHERE conversations.id=$1",
        [bot],
      )
    ).rows[0];
    const usage = (
      await pool.query(
        `SELECT model,auth,count(*) AS turns,count(input_tokens) AS measured,sum(input_tokens) AS input,sum(output_tokens) AS output,sum(cached_tokens) AS cached,sum(estimated_usd) AS estimate,count(estimated_usd) AS priced FROM runs WHERE conversation=$1 AND model IS NOT NULL GROUP BY model,auth ORDER BY max(created) DESC`,
        [bot],
      )
    ).rows;
    return {
      status: 200,
      body: {
        ...settings,
        ...(await knowledge(bot)),
        ...(await credentials(bot)),
        usage,
      },
    };
  }
  if (
    op === "group" &&
    valid(category, 40) &&
    category.trim() !== "Group chats"
  ) {
    await pool.query(
      "UPDATE bots SET category=$1 FROM conversations c WHERE bots.id=c.bot AND c.id=$2",
      [category.trim(), bot],
    );
    return { status: 200 };
  }
  if (
    op === "memory" &&
    typeof value === "string" &&
    value.length <= 2000 &&
    !value.includes("\0") &&
    Number.isSafeInteger(revision)
  ) {
    return transaction(async (c) => {
      await c.query("SELECT bot FROM conversations WHERE id=$1 FOR UPDATE", [
        bot,
      ]);
      const result = await c.query(
        `UPDATE bots SET memory=$1,identity_revision=nextval('events_seq_seq') FROM conversations c WHERE bots.id=c.bot AND c.id=$2 AND bots.identity_revision=$3 AND NOT EXISTS(SELECT 1 FROM runs WHERE conversation=c.id AND status IN ('queued','running','review','writing'))`,
        [value.trim(), bot, revision],
      );
      return { status: result.rowCount ? 200 : 409 };
    });
  }
  // Both count from the next reply, so they may change while one is running.
  if (
    (op === "effort" || op === "cyber") &&
    (value === null || (op === "effort" ? isEffort : isCyber)(value)) &&
    typeof input.remote === "string"
  ) {
    const result = await pool.query(
      `UPDATE bots SET ${op}=$1,effort_revision=nextval('events_seq_seq')
       FROM conversations c WHERE bots.id=c.bot AND c.id=$2 AND bots.auth=ANY($4) AND bots.remote_model=$3`,
      [
        value,
        bot,
        input.remote,
        op === "effort" ? ["chatgpt", "claude"] : ["chatgpt"],
      ],
    );
    return result.rowCount
      ? { status: 200, body: { ok: true } }
      : { status: 409 };
  }
  if (
    op === "automaticModel" &&
    typeof input.enabled === "boolean" &&
    Number.isSafeInteger(revision)
  ) {
    return transaction(async (c) => {
      await c.query("SELECT bot FROM conversations WHERE id=$1 FOR UPDATE", [
        bot,
      ]);
      const result = await c.query(
        `UPDATE bots SET auto_model=$1,economy=$4,identity_revision=nextval('events_seq_seq')
        FROM conversations c WHERE bots.id=c.bot AND c.id=$2 AND bots.identity_revision=$3 AND bots.auth='none'
        AND NOT EXISTS(SELECT FROM runs WHERE conversation=c.id AND status IN ('queued','running','review','writing'))`,
        [input.enabled, bot, revision, input.economy === true],
      );
      return result.rowCount
        ? { status: 200, body: { ok: true } }
        : { status: 409 };
    });
  }
  if (
    op === "remember" ||
    op === "dismissSuggestion" ||
    op === "correctFact" ||
    op === "forgetFact" ||
    op === "archiveFact" ||
    op === "restoreFact"
  )
    return editKnowledge(bot, input);
  if (
    op === "routing" &&
    typeof input.enabled === "boolean" &&
    Number.isSafeInteger(revision)
  ) {
    const result = await pool.query(
      "UPDATE bots SET auto_team=$1,identity_revision=nextval('events_seq_seq') FROM conversations c WHERE c.bot=bots.id AND c.id=$2 AND bots.identity_revision=$3",
      [input.enabled, bot, revision],
    );
    return { status: result.rowCount ? 200 : 409 };
  }
  if (op === "delegationLimit") {
    if (
      value !== null &&
      (typeof value !== "number" ||
        !Number.isInteger(value) ||
        value < 1 ||
        value > 2147483647)
    )
      return { status: 400 };
    const saved = await pool.query(
      "UPDATE bots SET delegation_limit=$2 FROM conversations c WHERE bots.id=c.bot AND c.id=$1",
      [bot, value],
    );
    return { status: saved.rowCount ? 200 : 404 };
  }
  // How many tasks a day it may give to other bots without being told whom. It
  // counts from the next one, so it may change while a reply is going.
  if (op === "choosing") {
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < -1 ||
      value > 10
    )
      return { status: 400 };
    await pool.query(
      "UPDATE bots SET auto_handoff=$2 FROM conversations c WHERE bots.id=c.bot AND c.id=$1",
      [bot, value],
    );
    return { status: 200 };
  }
  if (typeof op !== "string") return { status: 400 };
  const provider = input.provider === undefined ? "api-key" : input.provider;
  // The Claude login belongs to Claude Code. Disconnecting only stops Posse
  // from using it.
  if (provider === "claude" && op === "signin")
    return { status: await claudeSignin(input.another === true) };
  if (provider === "claude" && op === "signout")
    return { status: claudeSignout() };
  if (op === "signin") return { status: await chatgptSignin(origin) };
  // Someone changed their mind. A page they left open no longer counts.
  if (op === "cancelSignin")
    return { status: provider === "claude" ? claudeCancel() : chatgptCancel() };
  if (op === "manageUsage") return { status: await manageUsage() };
  if (op === "signout") return { status: await chatgptSignout() };
  if (op === "discover") {
    if (process.env.TEST_WORKSPACE === "1" && !standIn())
      return { status: 403 };
    try {
      if (provider === "chatgpt")
        return { status: 200, body: { models: await chatgptModels() } };
      if (provider === "claude")
        return { status: 200, body: { models: await claudeModels() } };
      if (loopback(provider))
        return { status: 200, body: { models: await discover(provider, "") } };
      if (!keyAuth(provider)) return { status: 400 };
      const key = apiKey(bot, provider);
      if (!key) return { status: 403 };
      return { status: 200, body: { models: await discover(provider, key) } };
    } catch (error) {
      return {
        status: 502,
        body: {
          catalog: error instanceof CatalogError ? error.reason : "unavailable",
        },
      };
    }
  }
  if (!keyAuth(provider)) return { status: 400 };
  if (
    op === "store" &&
    (typeof value !== "string" || !fitsKey(provider, value))
  )
    return { status: 400 };
  const whose = input.everyone === true ? everyone : bot;
  return { status: await vault(scope(whose, provider), op, passphrase, value) };
}

// A room owns its replies. Keep the saved speaker label, but remove the
// executable identity and private transcript only after explicit review.
export async function deleteBot(id: string, input: Record<string, unknown>) {
  return transaction(async (c) => {
    const current = (
      await c.query(
        `SELECT c.bot,c.generation,b.identity_revision,b.name FROM conversations c JOIN bots b ON c.bot=b.id WHERE c.id=$1 AND lifecycle<>'active' FOR UPDATE`,
        [id],
      )
    ).rows[0];
    if (
      !current ||
      current.generation !== input.generation ||
      current.identity_revision !== input.revision ||
      current.name !== input.name
    )
      return { status: 409 };
    if (
      (
        await c.query(
          "SELECT FROM retired_files WHERE conversation=$1 UNION ALL SELECT FROM retired_profiles WHERE conversation=$1",
          [id],
        )
      ).rowCount
    )
      return { status: 409 };
    const linked = await c.query(
      `SELECT 1 WHERE
      EXISTS(SELECT FROM rooms WHERE members @> jsonb_build_array(jsonb_build_object('id',$1::text)))
      OR EXISTS(SELECT FROM team_plans WHERE source=$1 OR $1=ANY(members))
      OR EXISTS(SELECT FROM handoffs WHERE source=$1 OR target=$1)
      OR EXISTS(SELECT FROM knowledge WHERE owner=$1 OR $1=ANY(recipients))
      OR EXISTS(SELECT FROM runs WHERE conversation=$1 AND round_id IS NOT NULL)`,
      [id],
    );
    if (linked.rowCount && input.detach !== true) return { status: 423 };
    if (
      (
        await c.query(
          "SELECT FROM team_plans WHERE (source=$1 OR $1=ANY(members)) AND state IN ('active','paused')",
          [id],
        )
      ).rowCount
    )
      return { status: 423 };
    if (
      (
        await c.query(
          `SELECT FROM runs WHERE conversation=$1 AND status IN ('coordinating','queued','running','review','writing')`,
          [id],
        )
      ).rowCount
    )
      return { status: 409 };
    if (
      (
        await c.query(
          `SELECT FROM file_requests JOIN runs ON runs.id=run WHERE conversation=$1 AND status='written'`,
          [id],
        )
      ).rowCount
    )
      return { status: 412 };
    if (linked.rowCount) {
      await c.query(
        `UPDATE rooms SET members=coalesce((SELECT jsonb_agg(m ORDER BY n) FROM jsonb_array_elements(members) WITH ORDINALITY AS entry(m,n) WHERE m->>'id'<>$1),'[]'::jsonb)
         WHERE members @> jsonb_build_array(jsonb_build_object('id',$1::text))`,
        [id],
      );
      await c.query(
        "UPDATE runs SET conversation=NULL WHERE conversation=$1 AND round_id IS NOT NULL",
        [id],
      );
      await c.query("DELETE FROM handoffs WHERE source=$1 OR target=$1", [id]);
      await c.query("DELETE FROM team_plans WHERE source=$1", [id]);
      await c.query("DELETE FROM knowledge WHERE owner=$1", [id]);
      await c.query(
        "UPDATE knowledge SET recipients=array_remove(recipients,$1) WHERE $1=ANY(recipients)",
        [id],
      );
    }
    const revoked = (
      await c.query(
        "DELETE FROM integrations WHERE conversation=$1 RETURNING *",
        [id],
      )
    ).rows;
    for (const table of ["devices", "routines", "inbox", "sources", "runs"])
      await c.query("DELETE FROM " + table + " WHERE conversation=$1", [id]);
    await c.query("DELETE FROM delegation_usage WHERE source=$1", [id]);
    await c.query("INSERT INTO retired_bots VALUES($1,$2)", [
      id,
      current.generation,
    ]);
    await c.query("DELETE FROM conversations WHERE id=$1", [id]);
    await c.query("DELETE FROM bots WHERE id=$1", [current.bot]);
    return { status: 200, revoked };
  });
}

// Counts only. Keep the actual delete guards inside the locked mutation.
export async function deletionImpact(id: string) {
  return (
    await pool.query(
      `
 SELECT
   (SELECT id FROM runs WHERE conversation=c.id AND status IN ('queued','running','review') AND auth IN ${includedAuth} AND tool_request IS NULL AND (file_grant IS NULL OR status='review') ORDER BY created LIMIT 1) AS stoppable,
   (SELECT count(*)::int FROM runs WHERE conversation=c.id AND status IN ('coordinating','queued','running','review','writing')) AS busy,
   (SELECT count(*)::int FROM routines WHERE conversation=c.id AND enabled) AS schedules,
   (SELECT count(*)::int FROM routines WHERE conversation=c.id AND calendar_digest IS NOT NULL) AS calendars,
   (SELECT count(*)::int FROM devices WHERE conversation=c.id AND paired) AS devices,
   (SELECT count(*)::int FROM sources WHERE conversation=c.id) AS sources,
   (SELECT count(*)::int FROM integrations WHERE conversation=c.id) AS connectors,
   (SELECT count(*)::int FROM inbox WHERE conversation=c.id) AS inbox,
   (SELECT count(*)::int FROM uploads WHERE conversation=c.id AND turn IS NOT NULL) AS attachments,
   (SELECT count(*)::int FROM file_requests f JOIN runs r ON r.id=f.run WHERE r.conversation=c.id AND r.status='written') AS files,
   (SELECT count(*)::int FROM knowledge WHERE owner=c.id OR c.id=ANY(recipients)) AS facts,
   (SELECT count(*)::int FROM rooms WHERE members @> jsonb_build_array(jsonb_build_object('id',c.id))) AS rooms,
   (SELECT count(*)::int FROM team_plans WHERE (source=c.id OR c.id=ANY(members)) AND state IN ('active','paused')) AS plans,
   (EXISTS(SELECT FROM team_plans WHERE source=c.id OR c.id=ANY(members))
    OR EXISTS(SELECT FROM handoffs WHERE source=c.id OR target=c.id)
    OR EXISTS(SELECT FROM runs WHERE conversation=c.id AND round_id IS NOT NULL)) AS history
 FROM conversations c WHERE c.id=$1`,
      [id],
    )
  ).rows[0];
}
