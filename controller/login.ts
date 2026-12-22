import {
  existsSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { resolve, join } from "node:path";

export function loginItem(home: string, app: string, enabled?: boolean) {
  const dir = join(home, "Library", "LaunchAgents");
  const file = join(dir, "local.posse.desktop.plist");
  const path = app
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>local.posse.desktop</string>
<key>RunAtLoad</key><true/>
<key>ProgramArguments</key><array><string>/usr/bin/open</string><string>-g</string><string>${path}</string></array>
</dict></plist>`;
  const exists = existsSync(file);
  if (exists && readFileSync(file, "utf8") !== plist)
    throw Error("Different installation owns this login item");
  if (enabled && !exists) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, plist, { flag: "wx", mode: 0o600 });
  }
  if (enabled === false && exists) unlinkSync(file);
  return { enabled: existsSync(file) };
}
export function desktopLogin(value: unknown) {
  const app = resolve("../..");
  if (
    process.platform !== "darwin" ||
    process.env.TEST_WORKSPACE === "1" ||
    !process.env.PERSONAL_AI_DATA ||
    !app.endsWith(".app") ||
    !existsSync(join(app, "Contents/MacOS/launcher"))
  )
    return { status: 200, body: { available: false } };
  if (value !== undefined && typeof value !== "boolean") return { status: 400 };
  try {
    return {
      status: 200,
      body: { available: true, ...loginItem(homedir(), app, value) },
    };
  } catch {
    return { status: 409 };
  }
}
