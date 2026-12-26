import { transaction } from "./database.ts";
import { includedAuth } from "./providers.ts";

export function reorder(
  ids: string[],
  source: string,
  target: string,
  after: boolean,
) {
  if (source === target || !ids.includes(source) || !ids.includes(target))
    return;
  const order = ids.filter((id) => id !== source);
  order.splice(order.indexOf(target) + Number(after), 0, source);
  return order;
}

export async function layout(id: string, input: Record<string, unknown>) {
  return transaction(async (c) => {
    const settings = (await c.query("SELECT * FROM roster_settings FOR UPDATE"))
      .rows[0];
    if (input.revision !== settings.revision) return 409;
    const rows = (
      await c.query(
        "SELECT c.id,b.category FROM conversations c JOIN bots b ON c.bot=b.id WHERE lifecycle='active' ORDER BY coalesce(placement,position),c.id FOR UPDATE",
      )
    ).rows;
    if (!rows.some((b) => b.id === id)) return 404;
    if (input.op === "undoMove") {
      const undo = settings.last_move;
      if (!undo || undo.revision !== settings.revision || undo.id !== id)
        return 409;
      await c.query(
        "UPDATE conversations c SET placement=m.n FROM unnest($1::text[]) WITH ORDINALITY AS m(id,n) WHERE c.id=m.id",
        [undo.order],
      );
      await c.query(
        "UPDATE bots SET category=$1 WHERE id=(SELECT bot FROM conversations WHERE id=$2)",
        [undo.category, id],
      );
      await c.query("UPDATE roster_settings SET featured=$1,last_move=NULL", [
        undo.featured,
      ]);
      return 200;
    }
    if (input.op === "feature") {
      await c.query(
        "UPDATE roster_settings SET featured=$1,revision=revision+1 WHERE featured IS DISTINCT FROM $1",
        [id],
      );
      return 200;
    }
    // The main bot keeps its place until another bot takes the role.
    if (settings.featured === id) return 409;
    const folder = input.folder;
    if (
      folder !== undefined &&
      (typeof folder !== "string" ||
        !settings.folders.includes(folder) ||
        rows.some((b) => b.category === folder && b.id !== settings.featured))
    )
      return 409;
    const target =
      folder === undefined
        ? rows.find((b) => b.id === input.target)
        : { id: null, category: folder };
    if (!target) return 400;
    const ids = rows
      .map((b) => b.id)
      .sort(
        (a, b) =>
          Number(b === settings.featured) - Number(a === settings.featured),
      );
    const order =
      folder === undefined
        ? reorder(ids, id, target.id, input.after === true)
        : [...ids.filter((key) => key !== id), id];
    if (!order) return 400;
    await c.query(
      "UPDATE conversations c SET placement=m.n FROM unnest($1::text[]) WITH ORDINALITY AS m(id,n) WHERE c.id=m.id",
      [order],
    );
    if (folder !== undefined || input.group === true)
      await c.query(
        "UPDATE bots SET category=$1 WHERE id=(SELECT bot FROM conversations WHERE id=$2)",
        [target.category, id],
      );
    const featured =
      target.id && settings.featured === target.id && !input.after
        ? id
        : settings.featured;
    const previous = {
      order: ids,
      id,
      featured: settings.featured,
      category: rows.find((b) => b.id === id).category,
    };
    await c.query(
      "UPDATE roster_settings SET featured=$1,last_move=$2::jsonb||jsonb_build_object('revision',revision)",
      [featured, JSON.stringify(previous)],
    );
    return 200;
  });
}
export async function lifecycle(id: string, input: Record<string, unknown>) {
  const state = (
    {
      pause: "paused",
      archive: "archived",
      trash: "deleted",
      restore: "active",
    } as Record<string, string>
  )[String(input.op)];
  if (!state) return 400;
  return transaction(async (c) => {
    const settings = (await c.query("SELECT * FROM roster_settings FOR UPDATE"))
      .rows[0];
    if (settings.revision !== input.layout) return 409;
    const rows = (
      await c.query(
        "SELECT c.*,b.identity_revision FROM conversations c JOIN bots b ON b.id=c.bot WHERE c.id=$1 FOR UPDATE",
        [id],
      )
    ).rows;
    if (
      !rows.length ||
      rows[0].generation !== input.generation ||
      rows[0].identity_revision !== input.revision ||
      (rows[0].lifecycle === "active") === (state === "active")
    )
      return 409;
    // Replace the main bot before deleting it. Pausing or archiving keeps the
    // role, so restoring the bot brings it back.
    if (state === "deleted" && settings.featured === id) return 424;
    return transition(
      c,
      [id],
      state,
      input.op === "trash" && typeof input.stop === "string"
        ? input.stop
        : undefined,
    );
  });
}

type Client = import("pg").PoolClient;
// The only bot in an empty list becomes the main one. An owner who runs several
// bots without a main one keeps that choice.
export async function claimMain(c: Client, id: string) {
  await c.query(
    "UPDATE roster_settings SET featured=$1 WHERE featured IS NULL AND NOT EXISTS(SELECT FROM conversations WHERE lifecycle='active' AND id<>$1)",
    [id],
  );
}
export async function groupAction(
  input: Record<string, unknown>,
  shared: (id: string) => boolean,
) {
  const { category, ids, name, op } = input;
  if (
    typeof category !== "string" ||
    !Array.isArray(ids) ||
    ids.some((i) => typeof i !== "string") ||
    new Set(ids).size !== ids.length
  )
    return 400;
  return transaction(async (c) => {
    const settings = (
      await c.query("SELECT revision,folders FROM roster_settings FOR UPDATE")
    ).rows[0];
    if (settings.revision !== input.revision) return 409;
    const folders: string[] = settings.folders;
    const save = async (order: string[]) => {
      await c.query(
        "UPDATE roster_settings SET folders=$1,revision=revision+1,last_move=NULL",
        [order],
      );
      return 200;
    };
    if (op === "orderGroups") {
      if (
        ids.length !== folders.length ||
        ids.some((id) => !folders.includes(id))
      )
        return 400;
      return save(ids);
    }
    if (op === "createGroup" || op === "renameGroup") {
      if (
        typeof name !== "string" ||
        !name.trim() ||
        name.length > 40 ||
        /[\p{Cc}\p{Cf}]/u.test(name) ||
        ["Group chats", "Pinned"].includes(name.trim())
      )
        return 400;
      if (folders.includes(name.trim())) return 409;
      if (op === "createGroup") return save([...folders, name.trim()]);
    }
    if (op !== "pauseAll" && !folders.includes(category)) return 409;
    const members = (
      await c.query(
        "SELECT c.id FROM conversations c JOIN bots b ON b.id=c.bot WHERE ($2::boolean OR b.category=$1) AND c.lifecycle='active' ORDER BY c.id FOR UPDATE",
        [category, op === "pauseAll"],
      )
    ).rows;
    if (
      members.length !== ids.length ||
      members.some((m) => !ids.includes(m.id))
    )
      return 409;
    if (op === "renameGroup" || op === "removeGroup") {
      if (op === "removeGroup" && category === "My bots") return 400;
      const next = op === "removeGroup" ? "My bots" : String(name).trim();
      await save([...new Set(folders.map((f) => (f === category ? next : f)))]);
      await c.query("UPDATE bots SET category=$1 WHERE category=$2", [
        next,
        category,
      ]);
      return 200;
    }
    if ((op !== "pauseGroup" && op !== "pauseAll") || !ids.length) return 400;
    if (ids.some(shared)) return 428;
    return transition(c, ids, "paused");
  });
}

async function transition(
  c: Client,
  ids: string[],
  state: string,
  stop?: string,
) {
  // Validate every member before disabling the first schedule.
  for (const id of ids) {
    if (
      (
        await c.query(
          "SELECT FROM runs WHERE conversation=$1 AND status IN ('coordinating','queued','running','review','writing') AND ($2::text IS NULL OR id::text<>$2 OR status IN ('coordinating','writing'))",
          [id, stop],
        )
      ).rowCount
    )
      return 409;
    if (
      state !== "active" &&
      (
        await c.query(
          "SELECT FROM team_plans WHERE state IN ('active','paused') AND (source=$1 OR $1=ANY(members))",
          [id],
        )
      ).rowCount
    )
      return 423;
  }
  if (stop) {
    // A changed run, a finished review or a write already in progress invalidates the consent.
    const changed = await c.query(
      `WITH stopped AS (
      UPDATE runs SET status=CASE WHEN status='review' THEN 'denied' ELSE 'cancelled' END,
        reason=CASE WHEN status<>'review' THEN 'stopped' END
      WHERE conversation=$1 AND id::text=$2 AND status IN ('queued','running','review') AND auth IN ${includedAuth} AND tool_request IS NULL AND (file_grant IS NULL OR status='review') RETURNING id,status)
      INSERT INTO events(run,kind,value) SELECT id,status,'Stopped when deleting bot' FROM stopped`,
      [ids[0], stop],
    );
    if (!changed.rowCount) return 409;
  }
  for (const id of ids) {
    if (state !== "active") {
      await c.query("DELETE FROM tool_reviews WHERE conversation=$1", [id]);
      await c.query("DELETE FROM schedule_drafts WHERE conversation=$1", [id]);
      await c.query(
        "UPDATE routines SET enabled=false,calendar_digest=NULL,revision=gen_random_uuid() WHERE conversation=$1",
        [id],
      );
      await c.query("UPDATE followups SET blocked=true WHERE conversation=$1", [
        id,
      ]);
      if (state === "deleted") {
        await c.query("DELETE FROM devices WHERE conversation=$1", [id]);
        await c.query("DELETE FROM sources WHERE conversation=$1", [id]);
      }
    }
    await c.query("UPDATE conversations SET lifecycle=$2 WHERE id=$1", [
      id,
      state,
    ]);
    if (state === "active") await claimMain(c, id);
  }
  return 200;
}
