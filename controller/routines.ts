import {
  checkEvents,
  sourceBinding,
  mailRequest,
  mailSource,
  mailDigest,
  resolveTeam,
  makeBrief,
  dailyBrief,
} from "./routine-work.ts";
import { condition, type Kind } from "./routine-triggers.ts";
import { catalog } from "./models.ts";
import { clock, day } from "./cadence.ts";
import { publishTime } from "./calendar.ts";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { pool, transaction } from "./database.ts";
import { separately } from "./separately.ts";
import { included } from "./providers.ts";
export const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const secret = () => randomBytes(24).toString("base64url");
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export function plain(text: unknown): text is string {
  return (
    typeof text === "string" &&
    !!text.trim() &&
    text.length <= 4000 &&
    !text.trim().startsWith("/")
  );
}
export async function redeem(code: string) {
  if (!/^[\w-]{32}$/.test(code)) return;
  const token = secret();
  const { rows } = await pool.query(
    "UPDATE devices SET paired=true,digest=$2,expires=now()+interval '30 days' WHERE conversation IN (SELECT id FROM conversations WHERE lifecycle='active') AND digest=$1 AND NOT paired AND expires>now() RETURNING conversation",
    [digest(code), digest(token)],
  );
  if (rows.length) return { token, conversation: rows[0].conversation };
}
export async function device(
  token: string,
  conversation: string,
  c?: PoolClient,
) {
  return (
    /^[\w-]{32}$/.test(token) &&
    !!(
      await (c ?? pool).query(
        "SELECT 1 FROM devices WHERE digest=$1 AND conversation=$2 AND paired AND expires>now()" +
          (c ? " FOR SHARE" : ""),
        [digest(token), conversation],
      )
    ).rowCount
  );
}
type Timing = {
  on_event?: Kind;
  id: string;
  name: string;
  zone: string;
  wall: string;
  daily: boolean;
  days: number[] | null;
  minutes: number | null;
  exceptions: string[];
  enabled: boolean;
};
const timing = async (c: PoolClient, conversation: string, id: string) =>
  (
    await c.query(
      `SELECT id,on_event,name,zone,daily,days,minutes,exceptions,enabled,to_char(wall,'YYYY-MM-DD"T"HH24:MI') AS wall FROM routines WHERE conversation=$1 AND id=$2 FOR UPDATE`,
      [conversation, id],
    )
  ).rows[0] as Timing | undefined;
// What a stored change amounts to, read from the rows on either side of it.
export function change(op: string, before?: Timing, after?: Timing) {
  const kept = after ?? before!;
  const skipped = after?.exceptions.find(
    (d) => !before?.exceptions.includes(d),
  );
  return {
    op:
      op === "merge"
        ? "merged"
        : !before && kept.on_event
          ? "watching"
          : !before
            ? "added"
            : !after
              ? "deleted"
              : op === "skip" || skipped
                ? "skipped"
                : before.enabled !== after.enabled
                  ? after.enabled
                    ? "resumed"
                    : "paused"
                  : JSON.stringify([
                        before.wall,
                        before.days,
                        before.minutes,
                      ]) !==
                      JSON.stringify([after.wall, after.days, after.minutes])
                    ? "moved"
                    : after.enabled
                      ? "updated"
                      : "paused",
    id: kept.id,
    name: kept.name,
    zone: kept.zone,
    wall: kept.wall,
    daily: kept.daily,
    days: kept.days,
    minutes: kept.minutes,
    ...(op === "skip" ? { skipped: before!.wall } : skipped ? { skipped } : {}),
  };
}
// A request made in chat keeps its result there. It is restricted, so it never
// becomes model context, and already seen, so it never counts as unread.
async function record(
  c: PoolClient,
  conversation: string,
  source: string,
  result: ReturnType<typeof change>,
) {
  const run = randomUUID();
  await c.query(
    "INSERT INTO runs(id,conversation,prompt,status,seen_status,restricted) VALUES($1,$2,$3,'schedule','schedule',true)",
    [run, conversation, source],
  );
  await c.query(
    "INSERT INTO events(run,kind,value) VALUES($1,'user',$2),($1,'schedule',$3)",
    [run, source, JSON.stringify(result)],
  );
  return { run, result };
}
// Undo adds to the note it takes back instead of leaving a second one.
async function takeBack(
  c: PoolClient,
  conversation: string,
  run: string,
  id: string,
) {
  const note = (
    await c.query(
      "SELECT value FROM events JOIN runs ON runs.id=run WHERE run=$1 AND conversation=$2 AND status='schedule' AND kind='schedule' ORDER BY seq DESC LIMIT 1",
      [run, conversation],
    )
  ).rows[0];
  if (!note) return;
  const last = JSON.parse(note.value);
  if (last.id === id && last.op !== "undone")
    await c.query(
      "INSERT INTO events(run,kind,value) VALUES($1,'schedule',$2)",
      [run, JSON.stringify({ ...last, op: "undone" })],
    );
}
export async function manage(
  conversation: string,
  input: Record<string, unknown>,
): Promise<{ status: number; body?: unknown }> {
  const { op, id, revision, name, prompt, zone, wall, daily, enabled } =
    input ?? {};
  const bad = { status: 400 },
    changed = (n: number | null) => ({ status: n ? 200 : 409 });
  const { chat, undo } = input ?? {};
  if (
    (chat !== undefined &&
      (typeof chat !== "string" || !chat.trim() || chat.length > 4000)) ||
    (undo !== undefined && (typeof undo !== "string" || !uuid.test(undo)))
  )
    return bad;
  // The change and its note in the chat are one commit.
  const apply = (sql: string, args: unknown[]) =>
    transaction(async (c) => {
      // Like the scheduler, hold the routine before touching its conversation.
      const before = chat
        ? await timing(c, conversation, id as string)
        : undefined;
      // Serialize changes with signed arrivals, which hold the conversation lock.
      if (op === "pause" || op === "delete" || op === "resume") {
        if (!chat) await timing(c, conversation, id as string);
        await c.query("SELECT FROM conversations WHERE id=$1 FOR UPDATE", [
          conversation,
        ]);
      }
      const result = await c.query(sql, args);
      if (!result.rowCount) return { status: 409 };
      const note = chat
        ? await record(
            c,
            conversation,
            (chat as string).trim(),
            change(
              op as string,
              before,
              await timing(c, conversation, id as string),
            ),
          )
        : undefined;
      if (undo) await takeBack(c, conversation, undo as string, id as string);
      return { status: 200, body: { ...result.rows[0], ...note } };
    });
  if (op === "draft" || op === "discard" || op === "pending") {
    return transaction(async (c) => {
      const owner = (
        await c.query(
          "SELECT generation,identity_revision,auth FROM conversations c JOIN bots b ON c.bot=b.id WHERE c.id=$1 AND lifecycle='active' FOR UPDATE",
          [conversation],
        )
      ).rows[0];
      if (!owner) return { status: 409 };
      await c.query(
        "DELETE FROM schedule_drafts WHERE conversation=$1 AND (expires<=now() OR revision<>$2 OR generation<>$3)",
        [conversation, owner.identity_revision, owner.generation],
      );
      const current = (
        await c.query(
          "SELECT id,proposal FROM schedule_drafts WHERE conversation=$1",
          [conversation],
        )
      ).rows[0];
      if (op === "pending")
        return { status: 200, body: { draft: current?.proposal } };
      if (current?.id !== input.previous) return { status: 409 };
      if (op === "discard") {
        await c.query("DELETE FROM schedule_drafts WHERE conversation=$1", [
          conversation,
        ]);
        return { status: 200 };
      }
      const p = input.proposal as Record<string, unknown>;
      if (
        !included(owner.auth) ||
        !p ||
        typeof p.id !== "string" ||
        !uuid.test(p.id) ||
        typeof p.source !== "string" ||
        p.source.length > 4000 ||
        (p.reminder !== undefined && typeof p.reminder !== "boolean") ||
        typeof p.prompt !== "string" ||
        p.prompt.length > 4000 ||
        typeof p.zone !== "string" ||
        typeof p.time !== "string" ||
        typeof p.tomorrow !== "boolean" ||
        (p.wall !== undefined && typeof p.wall !== "string") ||
        !Array.isArray(p.days) ||
        p.days.length > 7 ||
        p.days.some((i) => !Number.isInteger(i) || i < 0 || i > 6)
      )
        return bad;
      delete p.mail;
      if (mailRequest(p.prompt)) p.mail = await mailSource(c, conversation);
      delete p.team;
      const team = await resolveTeam(c, conversation, p.prompt);
      if (team) p.team = team;
      await c.query("DELETE FROM schedule_drafts WHERE conversation=$1", [
        conversation,
      ]);
      await c.query(
        "INSERT INTO schedule_drafts(conversation,id,proposal,generation,revision) VALUES($1,$2,$3,$4,$5)",
        [conversation, p.id, p, owner.generation, owner.identity_revision],
      );
      return { status: 200, body: { draft: p } };
    });
  }
  if (op === "history" && typeof id === "string" && uuid.test(id)) {
    const history = (
      await pool.query(
        `SELECT h.* FROM routines r CROSS JOIN LATERAL (
 SELECT d.due AS at,t.status,d.run,coalesce(d.trigger_kind,'schedule') AS origin FROM deliveries d JOIN runs t ON t.id=d.run WHERE d.routine=r.id AND t.conversation=r.conversation
 UNION ALL SELECT due,outcome,NULL,'check' FROM routine_checks WHERE routine=r.id
 UNION ALL SELECT e.settled,e.reason,NULL,i.kind FROM routine_events e JOIN inbox i ON e.item=i.id WHERE e.routine=r.id AND e.state='skipped'
 ORDER BY 1 DESC LIMIT 30) h WHERE r.conversation=$1 AND r.id=$2 ORDER BY h.at DESC`,
        [conversation, id],
      )
    ).rows;
    return { status: 200, body: { history } };
  }
  if (op === "list") {
    const routines = (
      await pool.query(
        `SELECT r.on_event,r.condition,r.fallback,r.fallback_prompt,r.event_binding,r.id,r.conversation,r.name,r.prompt,r.zone,r.minutes,to_char(r.until_day,'YYYY-MM-DD') AS until_day,r.mail_binding IS NOT NULL AS mail_digest,r.team_binding->'names' AS helpers,r.changes_only,r.local_model,r.reminder,
            (SELECT outcome FROM routine_checks k WHERE k.routine=r.id AND NOT EXISTS(SELECT FROM deliveries d WHERE d.routine=k.routine AND d.due>=k.due) ORDER BY k.due DESC LIMIT 1) AS quiet,r.daily,r.enabled,r.due,r.revision,r.days,r.exceptions,r.calendar_digest IS NOT NULL AS published,to_char(r.wall,'YYYY-MM-DD"T"HH24:MI') AS wall,
            (SELECT late FROM deliveries WHERE routine=r.id ORDER BY due DESC LIMIT 1) AS late,
            (SELECT runs.status FROM deliveries d JOIN runs ON runs.id=d.run
             WHERE d.routine=r.id AND runs.conversation=r.conversation
             ORDER BY d.due DESC LIMIT 1) AS last_status
          FROM routines r WHERE r.conversation=$1 ORDER BY r.due`,
        [conversation],
      )
    ).rows;
    const notices = (
      await pool.query(
        "SELECT run,name,status,created FROM deliveries JOIN runs ON runs.id=run WHERE conversation=$1 AND NOT seen AND status NOT IN ('running','queued') ORDER BY created DESC LIMIT 20",
        [conversation],
      )
    ).rows;
    const devices = (
      await pool.query(
        "SELECT id,paired,expires,file_approval FROM devices WHERE conversation=$1 AND expires>now() ORDER BY expires",
        [conversation],
      )
    ).rows;
    return {
      status: 200,
      body: {
        routines,
        sources: (
          await pool.query(
            "SELECT kind,revision,sender FROM sources WHERE conversation=$1",
            [conversation],
          )
        ).rows.map(({ kind, revision, sender }) => ({
          kind,
          binding: digest(revision),
          sender,
        })),
        recent: (
          await pool.query(
            `SELECT s.id FROM schedule_receipts s
          JOIN conversations c ON s.conversation=c.id AND s.generation=c.generation
          JOIN routines r ON r.conversation=c.id AND r.id=s.id AND s.target_revision=r.revision
          WHERE s.conversation=$1 AND s.confirmed>now()-interval '30 minutes'
          AND NOT EXISTS(SELECT FROM runs t WHERE t.conversation=$1 AND t.created>s.confirmed AND t.status<>'schedule' AND t.side_id IS NULL AND t.round_id IS NULL)
          AND NOT EXISTS(SELECT FROM schedule_receipts n WHERE n.conversation=$1 AND n.confirmed>s.confirmed)
          ORDER BY s.confirmed DESC LIMIT 1`,
            [conversation],
          )
        ).rows[0]?.id,
        notices,
        devices,
        models: catalog()
          .filter((m) => m.installed)
          .map(({ id, label }) => ({ id, label })),
      },
    };
  }
  if (op === "invite") {
    const code = secret();
    await pool.query(
      "DELETE FROM devices WHERE expires<=now() OR (conversation=$1 AND NOT paired)",
      [conversation],
    );
    await pool.query(
      "INSERT INTO devices(conversation,digest,file_approval) VALUES($1,$2,$3)",
      [conversation, digest(code), input.fileApproval === true],
    );
    return { status: 200, body: { code } };
  }
  if (typeof id !== "string" || !uuid.test(id)) return bad;
  if (op === "calendarOn" || op === "calendarOff")
    return publishTime(conversation, id, revision, op === "calendarOn");
  if (op === "revoke")
    return changed(
      (
        await pool.query(
          "DELETE FROM devices WHERE conversation=$1 AND id=$2",
          [conversation, id],
        )
      ).rowCount,
    );
  if (op === "seen")
    return changed(
      (
        await pool.query(
          "UPDATE deliveries SET seen=true FROM runs WHERE conversation=$1 AND runs.id=$2 AND run=runs.id AND status NOT IN ('running','queued')",
          [conversation, id],
        )
      ).rowCount,
    );
  if (
    revision !== undefined &&
    (typeof revision !== "string" || !uuid.test(revision))
  )
    return bad;
  if (op === "merge") {
    const parts = input.parts;
    if (
      !chat ||
      !Array.isArray(parts) ||
      parts.length < 2 ||
      parts.length > 10 ||
      parts.some(
        (x) =>
          !x ||
          typeof x.id !== "string" ||
          !uuid.test(x.id) ||
          typeof x.revision !== "string" ||
          !uuid.test(x.revision),
      ) ||
      new Set(parts.map((x) => x.id)).size !== parts.length ||
      typeof name !== "string" ||
      !name.trim() ||
      name.length > 80 ||
      !plain(prompt)
    )
      return bad;
    return transaction(async (c) => {
      const ids = parts.map((x) => x.id);
      const originals = (
        await c.query(
          `SELECT id,revision,on_event,event_binding FROM routines WHERE conversation=$1 AND id=ANY($2::uuid[]) AND mail_binding IS NULL AND team_binding IS NULL AND NOT reminder ORDER BY id FOR UPDATE`,
          [conversation, ids],
        )
      ).rows;
      if (
        parts.some(
          (x) =>
            !originals.some((o) => o.id === x.id && o.revision === x.revision),
        )
      )
        return { status: 409 };
      const owner = (
        await c.query(
          "SELECT auth FROM conversations c JOIN bots b ON c.bot=b.id WHERE c.id=$1 AND lifecycle='active' FOR UPDATE",
          [conversation],
        )
      ).rows[0];
      if (!owner || !included(owner.auth)) return { status: 409 };
      const first = originals[0];
      if (
        originals.some(
          (o) =>
            o.on_event !== first.on_event ||
            o.event_binding !== first.event_binding,
        )
      )
        return { status: 409 };
      if (
        first.on_event &&
        ((await sourceBinding(c, conversation, first.on_event)) !==
          first.event_binding ||
          (
            await c.query(
              "SELECT FROM routine_events WHERE routine=ANY($1::uuid[]) AND state='pending' LIMIT 1",
              [ids],
            )
          ).rowCount)
      )
        return { status: 409 };
      const added = await c.query(
        `INSERT INTO routines(id,conversation,name,prompt,zone,wall,daily,enabled,due,days,minutes,until_day,exceptions,changes_only,local_model,on_event,event_binding,condition,fallback,fallback_prompt,matched)
 SELECT $1,conversation,$2,$3,zone,wall,daily,true,due,days,minutes,until_day,exceptions,changes_only,local_model,on_event,event_binding,condition,fallback,fallback_prompt,matched FROM routines WHERE id=$4 AND due>now() ON CONFLICT DO NOTHING`,
        [id, name.trim(), prompt.trim(), ids[0]],
      );
      if (!added.rowCount) return { status: 409 };
      await c.query(
        "UPDATE routines SET enabled=false,revision=gen_random_uuid() WHERE id=ANY($1::uuid[])",
        [ids],
      );
      return {
        status: 200,
        body: await record(
          c,
          conversation,
          String(chat),
          change("merge", undefined, await timing(c, conversation, id)),
        ),
      };
    });
  }
  if (op === "pause")
    return apply(
      "UPDATE routines SET enabled=false,revision=gen_random_uuid() WHERE conversation=$1 AND id=$2 AND revision=$3 AND enabled RETURNING revision",
      [conversation, id, revision],
    );
  if (op === "resume") {
    return apply(
      `WITH ready AS (
      SELECT id,CASE WHEN due>now() THEN wall WHEN daily THEN following_wall(wall,zone,days,exceptions,minutes,until_day,now()) END AS dt
      FROM routines WHERE id=$1 AND conversation=$2 AND revision=$3 AND NOT enabled FOR UPDATE)
      UPDATE routines r SET enabled=true,revision=gen_random_uuid(),wall=ready.dt,due=CASE WHEN r.on_event IS NOT NULL AND NOT r.fallback THEN 'infinity'::timestamptz ELSE routine_instant(ready.dt,r.zone) END
      FROM ready WHERE r.id=ready.id AND ready.dt IS NOT NULL RETURNING revision`,
      [id, conversation, revision],
    );
  }
  if (op === "test") {
    return transaction(async (c) => {
      const r = (
        await c.query(
          `SELECT r.*,to_char(r.wall,'YYYY-MM-DD"T"HH24:MI') AS first_wall,b.auth FROM routines r JOIN conversations v ON v.id=r.conversation JOIN bots b ON v.bot=b.id WHERE r.id=$1 AND r.conversation=$2 AND revision=$3 AND lifecycle='active' FOR SHARE`,
          [id, conversation, revision],
        )
      ).rows[0];
      if (!r) return { status: 409 };
      const issue = await checkAccess(c, r, r.auth);
      const change = r.changes_only ? await chatProgress(c, r) : undefined;
      const occurrences = await c.query(
        `WITH RECURSIVE preview(dt,n) AS (
        SELECT wall,1 FROM routines WHERE id=$1
        UNION ALL SELECT following_wall(dt,zone,days,exceptions,minutes,until_day,routine_instant(dt,zone)),n+1 FROM preview CROSS JOIN routines WHERE id=$1 AND daily AND dt IS NOT NULL AND n<3)
        SELECT routine_instant(dt,zone) AS instant FROM preview CROSS JOIN routines WHERE id=$1 AND dt IS NOT NULL ORDER BY n`,
        [id],
      );
      return {
        status: 200,
        body: {
          times:
            r.on_event && !r.fallback
              ? []
              : occurrences.rows.map((t) => t.instant),
          issue: issue || change?.reason || "",
          enabled: r.enabled,
        },
      };
    });
  }
  if (op === "skip") {
    return apply(
      `
      WITH current_item AS (SELECT *, CASE WHEN daily THEN following_wall(wall,zone,days,exceptions,minutes,until_day,greatest(now(),due)) END AS dt FROM routines WHERE conversation=$1 AND id=$2 AND revision=$3 AND enabled AND (on_event IS NULL OR fallback) FOR UPDATE),
      record AS (INSERT INTO routine_checks(routine,due,outcome) SELECT id,due,'skipped' FROM current_item ON CONFLICT DO NOTHING)
      UPDATE routines r SET matched=false,enabled=n.dt IS NOT NULL,revision=gen_random_uuid(),wall=coalesce(n.dt,n.wall),due=coalesce(routine_instant(n.dt,n.zone),n.due)
      FROM current_item n WHERE r.id=n.id RETURNING r.revision`,
      [conversation, id, revision],
    );
  }
  if (op === "delete")
    return apply(
      "DELETE FROM routines WHERE conversation=$1 AND id=$2 AND revision=$3",
      [conversation, id, revision],
    );
  if (
    op !== "save" ||
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 80 ||
    !plain(prompt) ||
    typeof enabled !== "boolean" ||
    typeof daily !== "boolean" ||
    typeof zone !== "string" ||
    zone.length > 100 ||
    typeof wall !== "string" ||
    !/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(wall)
  )
    return bad;
  const date = new Date(wall + "Z");
  if (
    !Number.isFinite(date.valueOf()) ||
    date.toISOString().slice(0, 16) !== wall
  )
    return bad;
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
  } catch {
    return bad;
  }
  if (
    !(await pool.query("SELECT 1 FROM pg_timezone_names WHERE name=$1", [zone]))
      .rowCount
  )
    return bad;
  const days = input.days ?? null;
  if (
    days !== null &&
    (!daily ||
      !Array.isArray(days) ||
      !days.length ||
      days.length > 7 ||
      days.some((d) => !Number.isInteger(d) || d < 0 || d > 6))
  )
    return bad;
  const minutes = input.minutes ?? null,
    end = input.until_day ?? null;
  if (
    minutes !== null &&
    (typeof minutes !== "number" ||
      !Number.isInteger(minutes) ||
      minutes < 1 ||
      minutes > 10080 ||
      !daily ||
      days !== null)
  )
    return bad;
  if (
    end !== null &&
    (typeof end !== "string" ||
      !/^20\d\d-\d\d-\d\d$/.test(end) ||
      !Number.isFinite(Date.parse(end)) ||
      new Date(end).toISOString().slice(0, 10) !== end ||
      end < wall.slice(0, 10))
  )
    return bad;
  const exceptions = input.exceptions ?? [];
  if (
    !Array.isArray(exceptions) ||
    exceptions.length > 32 ||
    exceptions.some(
      (d) =>
        typeof d !== "string" ||
        !/^20\d\d-\d\d-\d\d$/.test(d) ||
        !Number.isFinite(Date.parse(d)) ||
        new Date(d).toISOString().slice(0, 10) !== d,
    ) ||
    exceptions.includes(wall.slice(0, 10)) ||
    (!revision && exceptions.length)
  )
    return bad;
  const changes = input.changes_only ?? false,
    model = input.local_model ?? null,
    reminder = input.reminder ?? false;
  if (
    typeof changes !== "boolean" ||
    typeof reminder !== "boolean" ||
    (changes && !daily) ||
    (model !== null && !catalog().some((m) => m.id === model && m.installed))
  )
    return bad;
  if (input.on_event != null) {
    const kind = input.on_event,
      rule = condition(input.condition),
      other = input.fallback_prompt ?? null;
    if (
      (kind !== "mail" && kind !== "webhook") ||
      rule === undefined ||
      typeof input.event_binding !== "string" ||
      input.fallback !== daily ||
      minutes ||
      end ||
      model ||
      changes ||
      reminder ||
      input.confirm ||
      (!daily && other !== null) ||
      (other !== null && !plain(other))
    )
      return bad;
    return transaction(async (c) => {
      const before = revision ? await timing(c, conversation, id) : undefined;
      if (revision && before?.on_event !== kind) return { status: 409 };
      const owner = (
        await c.query(
          "SELECT auth FROM conversations c JOIN bots b ON c.bot=b.id WHERE c.id=$1 AND lifecycle='active' FOR UPDATE",
          [conversation],
        )
      ).rows[0];
      if (
        !owner ||
        !included(owner.auth) ||
        (await sourceBinding(c, conversation, kind)) !== input.event_binding
      )
        return { status: 409 };
      const args = [
        conversation,
        id,
        name.trim(),
        prompt.trim(),
        zone,
        wall,
        daily,
        enabled,
        days,
        kind,
        rule,
        input.event_binding,
        other,
        exceptions,
      ];
      const due =
        "CASE WHEN $7 THEN routine_instant($6::timestamp,$5) ELSE 'infinity'::timestamptz END";
      const result = await c.query(
        revision
          ? `UPDATE routines SET matched=matched AND fallback AND $7 AND condition IS NOT DISTINCT FROM $11 AND prompt=$4,name=$3,prompt=$4,zone=$5,wall=$6,daily=$7,enabled=$8,days=$9,condition=$11,fallback=$7,fallback_prompt=$13,exceptions=$14,due=${due},revision=gen_random_uuid() WHERE conversation=$1 AND id=$2 AND on_event=$10 AND event_binding=$12 AND revision=$15 AND (NOT $8 OR ${due}>now()) RETURNING revision`
          : `INSERT INTO routines(conversation,id,name,prompt,zone,wall,daily,enabled,days,on_event,condition,event_binding,fallback_prompt,exceptions,due,fallback) SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,${due},$7 WHERE ${due}>now() ON CONFLICT DO NOTHING RETURNING revision`,
        revision ? [...args, revision] : args,
      );
      if (!result.rowCount) return { status: 409 };
      const note = chat
        ? await record(
            c,
            conversation,
            String(chat),
            change("save", before, await timing(c, conversation, id)),
          )
        : undefined;
      if (undo) await takeBack(c, conversation, String(undo), id);
      return { status: 200, body: { ...result.rows[0], ...note } };
    });
  }
  const fingerprint = digest(
    JSON.stringify([
      name,
      prompt,
      zone,
      wall,
      daily,
      days,
      enabled,
      changes,
      model,
      input.team ?? null,
      input.mail ?? null,
      ...(minutes || end ? [minutes, end] : []),
      ...(reminder ? ["reminder"] : []),
    ]),
  );
  const args = [
    conversation,
    id,
    name.trim(),
    prompt.trim(),
    zone,
    wall,
    daily,
    enabled,
    days,
  ];
  if (
    input.confirm === true &&
    (
      await pool.query(
        "SELECT FROM schedule_receipts WHERE conversation=$1 AND id=$2 AND fingerprint=$3",
        [conversation, id, fingerprint],
      )
    ).rowCount
  )
    return { status: 200 };
  const due = "routine_instant($6::timestamp,$5)";
  if (
    enabled &&
    !(
      await pool.query(
        "SELECT 1 WHERE routine_instant($1::timestamp,$2)>now()",
        [wall, zone],
      )
    ).rowCount
  )
    return bad;
  if (input.confirm === true) {
    return transaction(async (c) => {
      const owner = (
        await c.query(
          "SELECT generation,identity_revision,auth FROM conversations c JOIN bots b ON c.bot=b.id WHERE c.id=$1 AND lifecycle='active' FOR UPDATE",
          [conversation],
        )
      ).rows[0];
      if (!owner || !included(owner.auth)) return { status: 409 };
      if (
        (
          await c.query(
            "SELECT FROM schedule_receipts WHERE conversation=$1 AND id=$2 AND (fingerprint IS NULL OR fingerprint=$3)",
            [conversation, id, fingerprint],
          )
        ).rowCount
      )
        return { status: 200 };
      const p = (
        await c.query(
          "SELECT proposal FROM schedule_drafts WHERE conversation=$1 AND id=$2 AND generation=$3 AND revision=$4 AND expires>now()",
          [conversation, id, owner.generation, owner.identity_revision],
        )
      ).rows[0]?.proposal;
      if (
        !p ||
        !enabled ||
        revision ||
        p.prompt !== prompt ||
        name !== prompt.slice(0, 80) ||
        (p.minutes ?? null) !== minutes ||
        (p.until_day ?? null) !== end ||
        (p.reminder ?? false) !== reminder ||
        p.problem ||
        p.zone !== zone ||
        p.wall !== wall ||
        daily !== !!p.days.length ||
        JSON.stringify(days) !==
          JSON.stringify(p.days.length && p.days.length < 7 ? p.days : null)
      )
        return { status: 409 };
      if (
        p.team &&
        (input.team !== p.team.binding ||
          (await resolveTeam(c, conversation, prompt))?.binding !==
            p.team.binding)
      )
        return { status: 409 };
      if (
        mailRequest(prompt) &&
        (!p.mail ||
          p.mail.binding !== input.mail ||
          (await mailSource(c, conversation))?.binding !== input.mail)
      )
        return { status: 409 };
      const inserted = await c.query(
        `INSERT INTO routines(conversation,id,name,prompt,zone,wall,daily,enabled,due,days,changes_only,local_model,minutes,until_day,reminder) VALUES($1,$2,$3,$4,$5,$6,$7,$8,${due},$9,$10,$11,$12,$13,$14) ON CONFLICT DO NOTHING`,
        [...args, changes, model, minutes, end, reminder],
      );
      if (!inserted.rowCount) return { status: 409 };
      if (p.mail)
        await c.query("UPDATE routines SET mail_binding=$2 WHERE id=$1", [
          id,
          p.mail.binding,
        ]);
      if (p.team)
        await c.query("UPDATE routines SET team_binding=$2 WHERE id=$1", [
          id,
          p.team,
        ]);
      await c.query(
        "INSERT INTO schedule_receipts(conversation,id,fingerprint,generation,target_revision) SELECT conversation,id,$3,$4,revision FROM routines WHERE conversation=$1 AND id=$2",
        [conversation, id, fingerprint, owner.generation],
      );
      await c.query("DELETE FROM schedule_drafts WHERE conversation=$1", [
        conversation,
      ]);
      return {
        status: 200,
        body: await record(
          c,
          conversation,
          // Offered by the bot, so there is nothing the person typed.
          p.source.trim(),
          change("save", undefined, await timing(c, conversation, id)),
        ),
      };
    });
  }
  return apply(
    revision
      ? `UPDATE routines SET minutes=$15,until_day=$16,changes_only=coalesce($12,changes_only),local_model=CASE WHEN $13 THEN $14 ELSE local_model END,exceptions=coalesce($11,exceptions),days=$9,name=$3,prompt=$4,zone=$5,wall=$6,daily=$7,enabled=$8,due=${due},revision=gen_random_uuid() WHERE conversation=$1 AND id=$2 AND revision=$10 AND on_event IS NULL AND ((team_binding IS NULL AND mail_binding IS NULL) OR prompt=$4) AND NOT (to_char($6::timestamp,'YYYY-MM-DD')=ANY(coalesce($11,exceptions))) RETURNING revision`
      : `INSERT INTO routines(conversation,id,name,prompt,zone,wall,daily,enabled,due,days,changes_only,local_model,minutes,until_day,reminder) VALUES($1,$2,$3,$4,$5,$6,$7,$8,${due},$9,$10,$11,$12,$13,$14) ON CONFLICT DO NOTHING RETURNING revision`,
    revision
      ? [
          ...args,
          revision,
          input.exceptions ?? null,
          input.changes_only ?? null,
          Object.hasOwn(input, "local_model"),
          model,
          minutes,
          end,
        ]
      : [...args, changes, model, minutes, end, reminder],
  );
}
// One lock and one commit for the chat, queue job, receipt and next calendar date.
export async function tick(
  enqueue: (
    c: PoolClient,
    id: string,
    text: string,
    conversation: string,
  ) => Promise<number>,
  startTeam: (
    c: PoolClient,
    source: string,
    input: Record<string, unknown>,
    owner: { generation: number; revision: number },
  ) => Promise<{ status: number }>,
) {
  const ready =
    "enabled AND (due<=now() OR EXISTS(SELECT FROM routine_events e WHERE e.routine=routines.id AND e.state='pending'))";
  const due = await pool.query(
    `SELECT id FROM routines WHERE ${ready} ORDER BY due`,
  );
  // A schedule that can't run keeps its place and never delays another one.
  await separately(
    due.rows,
    (item) =>
      transaction(async (c) => {
        const r = (
          await c.query(
            `SELECT *,due<=now() AS scheduled,until_day<(now() AT TIME ZONE zone)::date AS expired,now()-due>interval '5 minutes' AS overdue,to_char(due AT TIME ZONE zone,'YYYY-MM-DD"T"HH24:MI') AS due_wall,(due AT TIME ZONE zone)::date=(now() AT TIME ZONE zone)::date AS same_day FROM routines WHERE id=$1 AND ${ready} FOR UPDATE SKIP LOCKED`,
            [item.id],
          )
        ).rows[0];
        if (!r) return;
        const owner = (
          await c.query(
            "SELECT auth,c.generation,b.identity_revision AS revision FROM conversations c JOIN bots b ON c.bot=b.id WHERE c.id=$1 AND lifecycle='active' FOR UPDATE",
            [r.conversation],
          )
        ).rows[0];
        if (!owner) return;
        let reason = r.expired
          ? "expired"
          : await checkAccess(c, r, owner?.auth);
        if (r.on_event) return checkEvents(c, r, reason, enqueue);
        let cursor: number | null = null;
        if (r.changes_only && !reason) {
          const progress = await chatProgress(c, r);
          cursor = progress.latest;
          reason = progress.reason;
        }
        const run = randomUUID();
        if (!reason && r.mail_binding) {
          if (!(await mailDigest(c, r.conversation, run, r.id, r.prompt)))
            reason = "unchanged";
        }
        if (!reason && r.team_binding) {
          const team = await resolveTeam(c, r.conversation, r.prompt);
          if (!team || team.binding !== r.team_binding.binding)
            reason = "team changed";
          else {
            const result = await startTeam(
              c,
              r.conversation,
              { op: "team", id: run, goal: r.prompt, steps: team.steps },
              owner,
            );
            if (result.status === 429) reason = "team limit reached";
            else if (result.status === 409) return;
            else if (result.status !== 202) reason = "team changed";
          }
        }
        if (reason)
          await c.query(
            "INSERT INTO routine_checks(routine,due,outcome) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
            [r.id, r.due, reason],
          );
        else {
          if (!r.team_binding && !r.mail_binding) {
            if (r.reminder) await remind(c, run, r);
            else if (dailyBrief(r.prompt))
              await makeBrief(c, r.conversation, run, r.id, r.prompt);
            else if ((await enqueue(c, run, r.prompt, r.conversation)) !== 202)
              return;
          }
          if (!r.mail_binding && r.local_model && !dailyBrief(r.prompt))
            await c.query(
              "UPDATE runs SET model=$2,fixed_model=true,auth='none' WHERE id=$1",
              [run, r.local_model],
            );
          await c.query(
            "INSERT INTO deliveries(routine,due,name,run,late,source_seq) VALUES($1,$2,$3,$4,$2::timestamptz < now() - interval '5 minutes',$5)",
            [r.id, r.due, r.name, run, cursor],
          );
        }
        await c.query(
          `WITH next AS (SELECT id,CASE WHEN daily THEN following_wall(wall,zone,days,exceptions,minutes,until_day,now()) END AS dt FROM routines WHERE id=$1)
 UPDATE routines r SET enabled=dt IS NOT NULL, revision=gen_random_uuid(),wall=coalesce(dt,wall),due=coalesce(routine_instant(dt,zone),due) FROM next WHERE r.id=next.id`,
          [r.id],
        );
      }),
    "Schedules",
  );
}

// Someone's own words come back to them as they are. A reminder never needs a
// model, so it still arrives when a plan is out of messages or offline.
async function remind(
  c: PoolClient,
  run: string,
  r: {
    conversation: string;
    prompt: string;
    overdue: boolean;
    due_wall: string;
    same_day: boolean;
  },
) {
  const what = r.prompt.charAt(0).toUpperCase() + r.prompt.slice(1);
  const words =
    "**Reminder:** " +
    what +
    (/[.!?…]$/.test(what) ? "" : ".") +
    (r.overdue
      ? `\n\nThis was due ${r.same_day ? "today" : day(r.due_wall)} at ${clock(r.due_wall)}. Posse couldn’t show it then.`
      : "");
  await c.query(
    "INSERT INTO runs(id,conversation,prompt,status,selection) VALUES($1,$2,$3,'done','Your own words · no model')",
    [run, r.conversation, r.prompt],
  );
  await c.query(
    // Like a hello, nobody typed this, so it stands alone.
    "INSERT INTO events(run,kind,value) VALUES($1,'user',$2),($1,'spoken','reminder'),($1,'text',$3),($1,'done','completed')",
    [run, r.prompt, words],
  );
}
async function checkAccess(
  c: PoolClient,
  r: {
    on_event?: Kind;
    event_binding?: string;
    local_model: string | null;
    conversation: string;
    prompt: string;
    mail_binding: string | null;
    team_binding: { binding: string } | null;
  },
  auth?: string,
) {
  if (
    r.on_event &&
    (await sourceBinding(c, r.conversation, r.on_event)) !== r.event_binding
  )
    return "account changed";
  if (!included(auth)) return "account changed";
  if (
    r.local_model &&
    !catalog().some((m) => m.installed && m.id === r.local_model)
  )
    return "model unavailable";
  if (
    r.mail_binding &&
    (await mailSource(c, r.conversation))?.binding !== r.mail_binding
  )
    return "account changed";
  if (
    r.team_binding &&
    (await resolveTeam(c, r.conversation, r.prompt))?.binding !==
      r.team_binding.binding
  )
    return "team changed";
  return "";
}
async function chatProgress(
  c: PoolClient,
  r: { conversation: string; id: string; baseline_seq: number },
) {
  const { latest, previous, working } = (
    await c.query(
      `
         SELECT (SELECT max(e.seq) FROM events e JOIN runs t ON t.id=e.run
         WHERE t.conversation=$1 AND t.side_id IS NULL AND t.round_id IS NULL AND NOT t.restricted
         AND t.status='done' AND e.kind='user' AND NOT EXISTS(SELECT FROM deliveries d WHERE d.run=t.id)) AS latest,
         max(d.source_seq) FILTER(WHERE t.status='done') AS previous,
         bool_or(t.status IN ('queued','running')) AS working
         FROM deliveries d JOIN runs t ON t.id=d.run WHERE d.routine=$2`,
      [r.conversation, r.id],
    )
  ).rows[0];

  return {
    latest,
    reason: working
      ? "waiting for previous reply"
      : !latest || latest <= Math.max(r.baseline_seq, previous ?? 0)
        ? "unchanged"
        : "",
  };
}
