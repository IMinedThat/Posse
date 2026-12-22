import { localClockRequest } from "./actions.ts";
import { session } from "./tool-session.ts";
import { transaction } from "./database.ts";
import { plain } from "./routines.ts";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export function toolReviewAction(
  conversation: string,
  input: Record<string, unknown>,
) {
  return transaction(async (c) => {
    const owner = (
      await c.query(
        "SELECT generation,identity_revision,auth FROM conversations c JOIN bots b ON c.bot=b.id WHERE c.id=$1 AND lifecycle='active' FOR UPDATE",
        [conversation],
      )
    ).rows[0];
    if (!owner) return { status: 409 };
    const scope = [conversation, owner.generation, owner.identity_revision];
    await c.query(
      "DELETE FROM tool_reviews WHERE conversation=$1 AND (expires<=now() OR generation<>$2 OR identity_revision<>$3)",
      scope,
    );
    const current = (
      await c.query("SELECT * FROM tool_reviews WHERE conversation=$1", [
        conversation,
      ])
    ).rows[0];
    const { op, id, source, revision } = input;
    if (op === "pending") return { status: 200, body: { review: current } };
    if (op === "start") {
      if (
        owner.auth !== "none" ||
        input.generation !== owner.generation ||
        input.identityRevision !== owner.identity_revision ||
        !plain(source) ||
        source.includes("\0")
      )
        return { status: 400 };
      if (current)
        return current.source === source
          ? { status: 200, body: { review: current } }
          : { status: 409 };
      const review = (
        await c.query(
          "INSERT INTO tool_reviews(conversation,generation,identity_revision,source) VALUES($1,$2,$3,$4) RETURNING *",
          [...scope, source],
        )
      ).rows[0];
      if (localClockRequest(source)) {
        const clocks = await c.query(
          "SELECT id,revision FROM integrations WHERE conversation=$1 AND generation=$2 AND provider='clock' AND enabled AND issue IS NULL AND checked IS NOT NULL",
          [conversation, owner.generation],
        );
        if (clocks.rowCount === 1) {
          const { id, revision } = clocks.rows[0];
          await c.query(
            "UPDATE tool_reviews SET target=$1,revision=$2 WHERE id=$3",
            [id, revision, review.id],
          );
          return {
            status: 200,
            body: {
              review: { ...review, target: id, revision },
              localClock: true,
            },
          };
        }
      }
      return { status: 200, body: { review } };
    }
    if (!current || current.id !== id || current.revision !== input.previous)
      return { status: 409 };
    if (op === "cancel") {
      await c.query("DELETE FROM tool_reviews WHERE conversation=$1", [
        conversation,
      ]);
      return { status: 200, body: {} };
    }
    if (op !== "choose" || typeof revision !== "string" || !uuid.test(revision))
      return { status: 400 };
    const review = (
      await c.query(
        `UPDATE tool_reviews t SET target=i.id, revision=i.revision,login=$3 FROM integrations i
 WHERE t.conversation=$1 AND i.conversation=t.conversation AND i.generation=t.generation AND i.enabled AND i.revision=$2
 AND (i.provider IN ('clock','docs','learn','grafana') OR (i.provider='custom' AND i.checked IS NOT NULL AND i.issue IS NULL))
 RETURNING t.*`,
        [conversation, revision, session(revision)],
      )
    ).rows[0];
    return review ? { status: 200, body: { review } } : { status: 409 };
  });
}
