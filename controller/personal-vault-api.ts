import type { Bot, PersonalVault } from "./personal-vault.ts";
import { VaultError } from "./personal-vault-rules.ts";

// Everything Settings asks for, always from the owner of this workspace. Only
// `reveal` answers with a secret, and only with the one that was asked for.
// `backup` answers with a file and the code that opens it, once.
export async function vaultRequest(
  vault: PersonalVault,
  bots: () => Promise<Bot[]>,
  b: any,
): Promise<{ status: number; body: unknown }> {
  try {
    let more: object = {};
    switch (b?.op) {
      case "state":
        // Asking how things are doesn't keep the vault open.
        return { status: 200, body: vault.state() };
      case "access":
        return { status: 200, body: vault.access(b.bot) };
      case "lock":
        vault.lock();
        break;
      case "setup":
        await vault.setup(b.passphrase);
        break;
      case "unlock":
        await vault.unlock(b.passphrase, b.copy);
        break;
      case "rekey":
        await vault.rekey(b.before, b.passphrase);
        break;
      case "confirm":
        await vault.confirm(b.passphrase);
        break;
      case "aside":
        await vault.aside();
        break;
      case "backup":
        more = { backup: await vault.backup(b.before) };
        break;
      case "wait":
        await vault.wait(b.minutes);
        break;
      case "add":
        more = { added: await vault.add(b.kind, b.title, b.values) };
        break;
      case "edit":
        more = {
          revoked: await vault.edit(b.id, b.revision, b.title, b.values),
        };
        break;
      case "remove":
        await vault.remove(b.id, b.revision);
        break;
      case "details":
        more = { details: vault.details(b.id) };
        break;
      case "reveal": {
        const value = vault.reveal(b.id, b.field);
        vault.stay();
        // It stays open for longer now, and the page has to know that.
        return { status: 200, body: { value, left: vault.state().left } };
      }
      case "grant": {
        const bot = (await bots()).find((x) => x.id === b.bot);
        if (!bot) throw new VaultError("This bot isn’t active.", 404);
        await vault.grant(b.id, b.revision, bot);
        break;
      }
      case "revoke":
        await vault.revoke(b.id, b.bot);
        break;
      case "preview":
        more = { preview: await vault.preview(b.name, b.text, b.code) };
        break;
      case "import":
        more = { imported: await vault.take(b.token, b.which) };
        break;
      case "drop":
        vault.drop();
        break;
      default:
        throw new VaultError("Check the details.");
    }
    vault.stay();
    return { status: 200, body: { ...vault.state(), ...more } };
  } catch (e) {
    // Anything unforeseen stays vague, because its text could hold a value.
    return e instanceof VaultError
      ? { status: e.status, body: { error: e.message, next: e.next } }
      : { status: 500, body: { error: "Something went wrong in the vault." } };
  }
}
