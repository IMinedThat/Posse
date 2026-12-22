import { accessSync, constants, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const revision = readFileSync(
  new URL("./hermes-revision", import.meta.url),
  "utf8",
).trim();
if (!/^[0-9a-f]{40}$/.test(revision)) throw Error("Invalid Hermes revision");

// Resolve before assigning a per-bot HOME. Never fall back to a legacy PyPI
// install or a different user's global CLI. The folder keeps the app's first
// name, AnyBot, so installations made then are still found.
export function hermesBinary() {
  const root =
    process.env.PERSONAL_AI_DATABASE === "container"
      ? "/opt/anybot/engines"
      : join(homedir(), ".local/share/anybot/engines");
  const directory = join(root, "hermes-" + revision);
  const executable = join(directory, ".venv/bin/hermes-acp");
  try {
    if (
      readFileSync(join(directory, ".anybot-revision"), "utf8").trim() !==
      revision
    )
      return;
    accessSync(executable, constants.X_OK);
    return executable;
  } catch {
    return;
  }
}
