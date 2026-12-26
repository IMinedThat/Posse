import { execFile } from "node:child_process";

// Keys live in the person's own Mac keychain. Test workspaces use memory.
// Checks can bring a stand-in for the keychain and never touch the real one.
const testing = () => process.env.TEST_WORKSPACE === "1";
const program = () =>
  testing() ? process.env.TEST_KEYCHAIN : "/usr/bin/security";
export const usable = () => process.platform === "darwin" && !!program();
function security(args: string[], input?: string) {
  return new Promise<string>((ok, fail) => {
    const child = execFile(
      program()!,
      args,
      { timeout: 10000 },
      (error, text) => (error ? fail(error) : ok(text)),
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(input);
  });
}
// Null means there is no such key. A locked keychain throws instead, so a
// saved key is never mistaken for a missing one and replaced.
export async function look(drawer: string, name: string) {
  try {
    const found = await security([
      "find-generic-password",
      "-s",
      drawer,
      "-a",
      name,
      "-w",
    ]);
    return found.trim() || null;
  } catch (error) {
    if ((error as { code?: unknown }).code === 44) return null;
    throw error;
  }
}
// The key goes in as input, so it never shows up in the list of programs. The
// program can report success and keep nothing, so it is read back before anybody
// relies on it.
export async function keep(drawer: string, name: string, key: string) {
  if (!/^[\w.-]{16,512}$/.test(key)) throw Error("Unexpected key");
  await security(
    ["-i"],
    `add-generic-password -U -s "${drawer}" -a "${name}" -w "${key}"\n`,
  );
  if ((await look(drawer, name)) !== key)
    throw Error("The keychain didn’t keep this key");
}
export async function discard(drawer: string, name: string) {
  await security(["delete-generic-password", "-s", drawer, "-a", name]);
}
