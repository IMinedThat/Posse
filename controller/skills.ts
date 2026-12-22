import { dependencies, requirements, safeTask } from "./procedure-check.ts";
import { pool, transaction } from "./database.ts";
export async function skills(bot: string, input: Record<string, unknown>) {
  const { op, id, name, steps, version } = input;
  if (op === "list")
    return {
      status: 200,
      body: {
        skills: (
          await pool.query(
            "SELECT id,name,steps,version,origin,source_version FROM skill_versions WHERE conversation=$1 ORDER BY created DESC",
            [bot],
          )
        ).rows,
      },
    };
  if (
    typeof id !== "string" ||
    !/^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/.test(
      id,
    ) ||
    !Number.isSafeInteger(version)
  )
    return { status: 400 };
  return transaction(async (c) => {
    const target = input.target;
    if (
      op === "copy" &&
      (typeof target !== "string" || target === bot || input.approved !== true)
    )
      return { status: 400 };
    const locked = await c.query(
      "SELECT c.id,c.generation,b.identity_revision FROM conversations c JOIN bots b ON c.bot=b.id WHERE c.id=ANY($1) AND c.lifecycle='active' ORDER BY c.id FOR UPDATE",
      [op === "copy" ? [bot, target] : [bot]],
    );
    if (!locked.rows.some((r) => r.id === bot)) return { status: 409 };
    const previous = (
      await c.query(
        "SELECT * FROM skill_versions WHERE conversation=$1 AND id=$2 ORDER BY version DESC LIMIT 1",
        [bot, id],
      )
    ).rows[0];
    const current = previous?.version ?? 0;
    if (version !== current) return { status: 409 };
    if (op === "copy") {
      const recipient = locked.rows.find((r) => r.id === target);
      if (
        !recipient ||
        recipient.identity_revision !== input.revision ||
        recipient.generation !== input.generation ||
        !previous ||
        previous.name !== name ||
        previous.steps !== steps ||
        !safeTask(name + "\n" + steps)
      )
        return { status: 409 };
      const copied = await c.query(
        `INSERT INTO skill_versions(conversation,id,version,name,steps,origin,source_version,copied_from)
        VALUES($1,gen_random_uuid(),1,$3,$4,'Shared copy',$5,$2) ON CONFLICT DO NOTHING`,
        [target, id, name, steps, current],
      );
      return { status: copied.rowCount ? 201 : 409 };
    }
    if (op === "remove" && current > 0) {
      await c.query(
        "DELETE FROM skill_versions WHERE conversation=$1 AND id=$2",
        [bot, id],
      );
      return { status: 200 };
    }
    if (
      op !== "save" ||
      typeof steps !== "string" ||
      !steps.trim() ||
      steps.length > 3000 ||
      typeof name !== "string" ||
      !name.trim() ||
      name.length > 80 ||
      /[\r\n]/.test(name) ||
      !safeTask(name + "\n" + steps) ||
      requirements(steps).some((k) => !dependencies.includes(k)) ||
      /[\x00]/.test(steps + name)
    )
      return { status: 400 };
    const imported = input.origin === "Imported";
    const source = imported
      ? (input.source_version ?? null)
      : (previous?.source_version ?? null);
    if (
      source !== null &&
      (typeof source !== "number" ||
        !Number.isSafeInteger(source) ||
        source < 1 ||
        source > 2147483647)
    )
      return { status: 400 };
    await c.query(
      "INSERT INTO skill_versions(conversation,id,version,name,steps,origin,source_version) VALUES($1,$2,$3,$4,$5,$6,$7)",
      [
        bot,
        id,
        current + 1,
        name.trim(),
        steps.trim(),
        imported ? "Imported" : (previous?.origin ?? "Personal"),
        source,
      ],
    );
    return { status: 201, body: { version: current + 1 } };
  });
}
