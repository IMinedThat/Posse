import type { PoolClient } from "pg";
import { delegation } from "./delegation.ts";
import { included } from "./providers.ts";

export function dailyBrief(prompt: string) {
  return /^(?:(?:give|send) me (?:a |my )?)?(?:local |my )?(?:daily|morning) brief(?:ing)?[.!]?$/i.test(
    prompt.trim(),
  );
}

export async function makeBrief(
  c: PoolClient,
  bot: string,
  id: string,
  routine: string,
  question: string,
) {
  const counts = (
    await c.query(
      `SELECT
 (SELECT count(*) FROM routines WHERE conversation=$1 AND id<>$2 AND enabled AND due>=now() AND due<now()+interval '24 hours') AS upcoming,
 (SELECT count(*) FROM inbox WHERE conversation=$1 AND decision='pending' AND kind='mail') AS mail,
 (SELECT count(*) FROM runs WHERE conversation=$1 AND status='error' AND changed>now()-interval '24 hours' AND side_id IS NULL AND round_id IS NULL AND NOT restricted) AS failed`,
      [bot, routine],
    )
  ).rows[0];
  const answer = [
    "**Daily brief**",
    "Upcoming routines in the next 24 hours · " + counts.upcoming,
    "Mail awaiting review · " + counts.mail,
    "Failed replies in the last 24 hours · " + counts.failed,
  ].join("\n\n");
  await c.query(
    "INSERT INTO runs(id,conversation,prompt,status,restricted,selection) VALUES($1,$2,$3,'done',true,'Local counts · no model')",
    [id, bot, question],
  );
  await c.query(
    "INSERT INTO events(run,kind,value) VALUES($1,'user',$2),($1,'text',$3),($1,'done','completed')",
    [id, question, answer],
  );
}

// Persist the reviewed identities, never a name that could later refer to another bot.
export async function resolveTeam(
  c: PoolClient,
  source: string,
  prompt: string,
) {
  if (!/^(?:ask |have |@)/i.test(prompt)) return null;
  const bots = (
    await c.query(
      "SELECT c.id,b.name,b.auth,b.category,b.role_label,b.auto_team,c.generation,b.identity_revision FROM conversations c JOIN bots b ON c.bot=b.id WHERE c.lifecycle='active' ORDER BY c.id FOR SHARE",
    )
  ).rows;
  const parsed = delegation(prompt, source, bots);
  if (!parsed || !("steps" in parsed)) return null;
  const members = bots.filter(
    (b) => b.id === source || parsed.steps.some((s) => s.bot === b.id),
  );
  if (members.some((b) => !included(b.auth))) return null;
  return {
    names: members.filter((b) => b.id !== source).map((b) => b.name),
    binding: JSON.stringify(
      members.map((b) => [b.id, b.generation, b.identity_revision]),
    ),
    steps: parsed.steps,
  };
}

import { createHash } from "node:crypto";
export function mailRequest(text: string) {
  return /^(?:please )?(?:summari[sz]e|check|show me|review) (?:my |the )?(?:unread |new |pending )?(?:support )?(?:e?mail|emails|inbox)\b/i.test(
    text,
  );
}

export async function mailSource(c: PoolClient, bot: string) {
  const source = (
    await c.query(
      "SELECT revision,address,sender FROM sources WHERE conversation=$1 AND kind='mail' FOR SHARE",
      [bot],
    )
  ).rows[0];
  return source
    ? {
        address: source.address,
        sender: source.sender,
        binding: createHash("sha256").update(source.revision).digest("hex"),
      }
    : null;
}

export async function mailDigest(
  c: PoolClient,
  bot: string,
  run: string,
  routine: string,
  question: string,
) {
  const items = (
    await c.query(
      `SELECT i.id,left(i.body,120) AS preview FROM inbox i
 JOIN sources s ON s.conversation=i.conversation AND s.kind=i.kind AND s.revision=i.source_revision
 WHERE i.conversation=$1 AND i.kind='mail' AND i.decision='pending' AND i.recipient=s.address AND i.reply_to=s.sender
 AND NOT EXISTS(SELECT FROM routine_mail WHERE routine=$2 AND item=i.id)
 ORDER BY i.received,i.id LIMIT 10 FOR UPDATE OF i`,
      [bot, routine],
    )
  ).rows;
  if (!items.length) return false;
  const text = [
    "New mail for review · " + items.length,
    ...items.map((i) => "    " + i.preview.replace(/[\p{Cc}\p{Cf}]/gu, " ")),
    "Open Inbox to review. Nothing was sent or marked as read.",
  ].join("\n\n");
  await c.query(
    "INSERT INTO runs(id,conversation,prompt,status,restricted,selection) VALUES($1,$2,$3,'done',true,'Inbox previews · no model')",
    [run, bot, question],
  );
  await c.query(
    "INSERT INTO events(run,kind,value) VALUES($1,'user',$2),($1,'text',$3),($1,'done','completed')",
    [run, question, text],
  );
  await c.query(
    "INSERT INTO routine_mail(routine,item) SELECT $1,unnest($2::uuid[])",
    [routine, items.map((i) => i.id)],
  );
  return true;
}

import {
  matches,
  eventPrompt,
  fallbackNote,
  type Kind,
  type Condition,
} from "./routine-triggers.ts";
import { randomUUID } from "node:crypto";

type EventRoutine = {
  id: string;
  conversation: string;
  name: string;
  prompt: string;
  on_event: Kind;
  condition: Condition | null;
  event_binding: string;
  fallback_prompt: string | null;
  matched: boolean;
  due: Date;
  scheduled: boolean;
};
export async function sourceBinding(c: PoolClient, bot: string, kind: Kind) {
  const source = (
    await c.query(
      "SELECT revision FROM sources WHERE conversation=$1 AND kind=$2 FOR SHARE",
      [bot, kind],
    )
  ).rows[0];
  return source && createHash("sha256").update(source.revision).digest("hex");
}

// The caller holds the routine and conversation locks. Drain arrivals before
// deciding whether the clock should run. A busy chat keeps its place.
export async function checkEvents(
  c: PoolClient,
  r: EventRoutine,
  issue: string,
  enqueue: (
    c: PoolClient,
    id: string,
    text: string,
    bot: string,
  ) => Promise<number>,
) {
  const items = (
    await c.query(
      `SELECT i.* FROM routine_events e JOIN inbox i ON e.item=i.id
 WHERE e.routine=$1 AND e.state='pending' AND i.conversation=$2
 ORDER BY i.received,i.id LIMIT 50 FOR UPDATE OF e,i`,
      [r.id, r.conversation],
    )
  ).rows;
  async function deliver(prompt: string, kind: string) {
    const run = randomUUID();
    if ((await enqueue(c, run, "Routine · " + r.name, r.conversation)) !== 202)
      return;
    await c.query(
      "UPDATE runs SET restricted=true,routine_input=$2 WHERE id=$1",
      [run, prompt],
    );
    await c.query(
      `INSERT INTO deliveries(routine,due,name,run,late,trigger_kind)
 VALUES($1,coalesce($2::timestamptz,clock_timestamp()),$3,$4,coalesce($2::timestamptz<now()-interval '5 minutes',false),$5)`,
      [r.id, kind === "fallback" ? r.due : null, r.name, run, kind],
    );
    return run;
  }
  for (const item of items) {
    const reason =
      issue ||
      (item.kind !== r.on_event ||
      !item.source_revision ||
      createHash("sha256").update(item.source_revision).digest("hex") !==
        r.event_binding
        ? "account changed"
        : item.decision !== "pending"
          ? "already reviewed"
          : !matches(r.condition, item.body)
            ? "condition not met"
            : "");
    const run = reason
      ? null
      : await deliver(eventPrompt(r.prompt, r.on_event, [item]), r.on_event);
    if (!reason && !run) return;
    await c.query(
      "UPDATE routine_events SET state=$3,reason=$4,run=$5,settled=now() WHERE routine=$1 AND item=$2",
      [r.id, item.id, run ? "done" : "skipped", reason || null, run],
    );
    if (run) {
      await c.query("UPDATE routines SET matched=true WHERE id=$1", [r.id]);
      return;
    }
  }
  if (!r.scheduled || items.length === 50) return;
  const skip = issue || (r.matched ? "already ran" : "");
  if (skip)
    await c.query(
      "INSERT INTO routine_checks(routine,due,outcome) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
      [r.id, r.due, skip],
    );
  else if (
    !(await deliver(fallbackNote(r.fallback_prompt || r.prompt), "fallback"))
  )
    return;
  await c.query(
    `WITH next AS (SELECT following_wall(wall,zone,days,exceptions,NULL,NULL,now()) dt FROM routines WHERE id=$1)
 UPDATE routines SET matched=false,revision=gen_random_uuid(),wall=dt,due=routine_instant(dt,zone) FROM next WHERE id=$1`,
    [r.id],
  );
}
