import type { AppAction } from "./app-actions.ts";
import { pool } from "./database.ts";
import type { Draft } from "./drafts.ts";
import { emailOutcome } from "./email-outcome.ts";
import type { Outcome } from "./outcomes.ts";

// The outcome of an email the service just confirmed. What the bot called it is
// saved with its step. Trouble with that must never make a sent email look like
// anything else, so then its subject has to do, or nothing is said at all.
export async function sentEmail(
  draft: Draft,
  action: AppAction,
  own?: string,
): Promise<Outcome | undefined> {
  const called = await pool
    .query(
      `SELECT value::jsonb->'called' AS called FROM events
       WHERE run=$1 AND CASE WHEN kind='step'
         THEN value::jsonb->>'n'=$2 AND value::jsonb ? 'called' END
       ORDER BY seq DESC LIMIT 1`,
      [draft.run, String(draft.step)],
    )
    .then(({ rows }) => rows[0]?.called ?? undefined)
    .catch(() => undefined);
  try {
    return emailOutcome(draft, action, called, own);
  } catch {
    return undefined;
  }
}
