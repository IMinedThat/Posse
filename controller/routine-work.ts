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
 (SELECT count(*) FROM routines WHERE conversation=$1 AND id<>$2 AND enabled AND due<now()+interval '24 hours') AS upcoming,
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
