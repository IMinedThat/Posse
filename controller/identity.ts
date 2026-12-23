import { transaction } from "./database.ts";
import { avatars } from "./preset.ts";

export async function editIdentity(
  conversation: string,
  revision: number,
  value: unknown,
) {
  if (!value || typeof value !== "object" || !Number.isSafeInteger(revision))
    return 400;
  const { name, avatar, color, role_label, instructions } = value as Record<
    string,
    unknown
  >;
  if (
    (role_label !== undefined &&
      (typeof role_label !== "string" ||
        role_label.length > 120 ||
        /[\p{Cc}\p{Cf}]/u.test(role_label))) ||
    typeof name !== "string" ||
    !name.trim() ||
    name.length > 40 ||
    typeof instructions !== "string" ||
    instructions.length > 1200 ||
    /[\p{Cc}\p{Cf}]/u.test(name) ||
    instructions.includes("\0") ||
    (color != null &&
      (typeof color !== "string" || !/^#[a-f0-9]{6}$/i.test(color))) ||
    typeof avatar !== "number" ||
    !avatars.includes(avatar)
  )
    return 400;
  try {
    return await transaction(async (c) => {
      const {
        rows: [bot],
      } = await c.query(
        "SELECT bot,identity_revision FROM conversations JOIN bots ON bot=bots.id WHERE conversations.id=$1 FOR UPDATE",
        [conversation],
      );
      if (bot.identity_revision !== revision) return 409;
      if (
        (
          await c.query(
            "SELECT 1 FROM runs WHERE conversation=$1 AND status IN ('queued','running','review','writing')",
            [conversation],
          )
        ).rowCount
      )
        return 409;
      await c.query(
        "UPDATE bots SET role_label=coalesce($7,role_label),color=CASE WHEN $6 THEN $5 ELSE color END,name=$1,avatar=$2,instructions=$3,identity_revision=nextval('events_seq_seq') WHERE id=$4",
        [
          name.trim(),
          avatar,
          instructions.trim(),
          bot.bot,
          color ?? null,
          color !== undefined,
          role_label ?? null,
        ],
      );
      return 200;
    });
  } catch (e) {
    if ((e as { code?: string }).code === "23505") return 422;
    throw e;
  }
}
