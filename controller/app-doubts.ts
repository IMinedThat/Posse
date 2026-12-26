import { pool } from "./database.ts";
import { clip } from "./briefing.ts";
import { standing, stepped, type Step } from "./steps.ts";

// Changes in this chat that went out and never got an answer. Asking for the same
// one again later is fine, but it may already be there, so the person has to know
// before it is made a second time. Only what Posse wrote down itself counts.
type Change = { title: string; asked: [string, string][] };
const same = (step: Step, app: string, { title, asked }: Change) =>
  !!step.write &&
  step.title === title &&
  // The account behind it only has a name once there are several.
  step.service?.split(" · ")[0] === app &&
  JSON.stringify(step.asked ?? []) ===
    JSON.stringify(asked.map(([name, value]) => [name, clip(value, 16000)]));
// The latest try decides: once one got through, there is nothing left to doubt.
export function doubted(
  replies: { over: boolean; steps: Step[] }[],
  app: string,
  change: Change,
) {
  for (const { over, steps } of replies)
    for (const step of [...steps].reverse())
      if (same(step, app, change)) {
        const how = standing(step, over);
        if (how === "check") return true;
        if (how === "done") return false;
      }
  return false;
}
export async function unsettled(
  bot: string,
  reply: string,
  app: string,
  change: Change,
) {
  const { rows } = await pool.query(
    `SELECT r.status, array_agg(e.value ORDER BY e.seq) AS steps
     FROM runs r JOIN events e ON e.run=r.id AND e.kind='step'
     WHERE r.conversation=$1 AND r.id<>$2 AND r.created>now()-interval '7 days'
     GROUP BY r.id,r.status,r.created ORDER BY r.created DESC LIMIT 200`,
    [bot, reply],
  );
  return doubted(
    rows.map(({ status, steps }) => ({
      over: !["queued", "running", "review"].includes(status),
      steps: (steps as string[]).reduce(
        (all, value) => stepped(all, value),
        [] as Step[],
      ),
    })),
    app,
    change,
  );
}
