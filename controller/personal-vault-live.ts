import type { Turn } from "./app-actions.ts";
import type { Approvals } from "./composio-api.ts";
import { pool } from "./database.ts";
import * as permissions from "./permission-store.ts";
import { personalVault } from "./personal-vault.ts";
import { vaultRequest } from "./personal-vault-api.ts";
import { vaultTools } from "./personal-vault-use.ts";
import { pinned } from "./remote.ts";
import { root } from "./workspace.ts";

// The vault of this workspace, with everything around it. Only worker.ts needs
// this. It starts locked each time Posse opens.
const vault = personalVault(root + "/personal-vault.enc");
Object.assign(permissions.vaultAccess, {
  withdraw: vault.withdraw,
  cut: vault.cut,
});
export async function vaultRoute(input: any) {
  const result = await vaultRequest(
    vault,
    async () =>
      (
        await pool.query(
          "SELECT c.id,b.name FROM conversations c JOIN bots b ON b.id=c.bot WHERE c.lifecycle='active'",
        )
      ).rows,
    input,
  );
  if (input?.op === "lock")
    for (const pending of permissions.approvals.pending.values())
      if (pending.review.vaultRows) pending.finish("over");
  // Beside the answers to its questions, in the history of that bot. Which entry
  // it was stays in the vault.
  const done = {
    grant: "Access to an entry given",
    revoke: "Access to an entry taken back",
  };
  if (
    result.status === 200 &&
    Object.hasOwn(done, input.op) &&
    typeof input.bot === "string"
  )
    await permissions.log(
      input.bot,
      "setting",
      done[input.op as keyof typeof done],
      "Vault",
    );
  return result;
}
// For a bot that is gone. Its chat is deleted either way.
export const withdrawFromVault = (bot: string) =>
  vault
    .withdraw(bot)
    .catch(() => console.error("Vault access of a deleted bot remains"));
const receivers: Record<string, string> = {
  chatgpt: "ChatGPT",
  claude: "Claude",
};
// The part of the vault in Permissions has a switch of its own.
const allowed = async (bot: string) =>
  (await permissions.partFor(bot, "vault")) !== "block";
export const toolsFromVault = async (
  bot: string,
  approvals: Approvals,
  turn: Turn,
  auth: string,
) =>
  !(await allowed(bot))
    ? []
    : vaultTools(bot, {
        vault,
        wait: (...question) => approvals.wait(...question),
        over: (id) => approvals.pending.get(id)?.finish("over"),
        log: (whose, result, title) =>
          permissions.log(whose, result, title, "Vault"),
        active: async (id) =>
          !!(
            await pool.query(
              "SELECT FROM conversations WHERE id=$1 AND lifecycle='active'",
              [id],
            )
          ).rowCount && (await allowed(id)),
        outside: () => turn.outside,
        shared: () => void (turn.shared = true),
        receiver: receivers[auth],
        reach: async (url) => {
          const send = await pinned(url);
          return (path, signal, headers) => send(path, signal, headers);
        },
      });
