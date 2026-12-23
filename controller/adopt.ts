import type { Pool, PoolClient } from "pg";
import { chatgptModels, chatgptStatus, standIn } from "./chatgpt.ts";
import { claudeModels, claudeStatus } from "./claude.ts";
import { pool } from "./database.ts";
import { hasLocal, testing } from "./models.ts";

export type Answering = { auth: string; model: string };
// The plan and model the person's bots already use, their main bot's first.
export async function usual(c: Pool | PoolClient = pool) {
  return (
    await c.query(
      `SELECT b.auth,b.remote_model AS model FROM conversations c JOIN bots b ON b.id=c.bot
       LEFT JOIN roster_settings s ON s.featured=c.id
       WHERE b.auth IN ('chatgpt','claude') AND b.remote_model IS NOT NULL AND c.lifecycle='active'
       ORDER BY (s.featured IS NOT NULL) DESC,coalesce(c.placement,c.position),c.id LIMIT 1`,
    )
  ).rows[0] as Answering | undefined;
}
async function connected(): Promise<Answering | undefined> {
  const [chatgpt, claude] = await Promise.all([
    chatgptStatus().then((x) => x.subscription),
    claudeStatus().then((x) => x.claude),
  ]);
  const now = await usual();
  if (now && (now.auth === "chatgpt" ? chatgpt : claude)) return now;
  // Nothing uses a plan yet, so start with what the service lists first.
  for (const [auth, ready, list] of [
    ["chatgpt", chatgpt, chatgptModels],
    ["claude", claude, claudeModels],
  ] as const) {
    if (!ready) continue;
    const models = await list().catch(() => []);
    const first = models.find((m) => !m.older) ?? models[0];
    if (first) return { auth, model: first.id };
  }
}
let running: Promise<void> | undefined;
// Without a model on this computer, a bot that has nothing to answer with gets
// the plan the person connected. With one, nobody's choice is touched.
export function adopt(
  move: (
    bot: string,
    generation: number,
    to: { connection: string; remote: string },
  ) => Promise<number>,
) {
  // A test never reaches for the accounts of whoever runs it.
  if (hasLocal() || (testing() && !standIn())) return Promise.resolve();
  return (running ??= (async () => {
    const waiting = (
      await pool.query(
        "SELECT c.id,c.generation FROM conversations c JOIN bots b ON b.id=c.bot WHERE b.auth='none' AND c.lifecycle='active'",
      )
    ).rows;
    if (!waiting.length) return;
    const plan = await connected();
    if (!plan) return;
    for (const { id, generation } of waiting)
      await move(id, generation, { connection: plan.auth, remote: plan.model });
    // A schedule can name a model on this computer. Its bot answers now.
    await pool.query(
      "UPDATE routines SET local_model=NULL WHERE local_model IS NOT NULL",
    );
  })()
    .catch(() => {})
    .finally(() => {
      running = undefined;
    }));
}
