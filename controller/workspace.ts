import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
process.umask(0o077);
const test = process.env.TEST_WORKSPACE === "1";
// Native package checks can run during browser endurance tests. Only disposable
// workspaces may select these loopback ports.
export const nativeSmoke = test && process.env.NATIVE_SMOKE === "1";
export const compose = !test && process.env.PERSONAL_AI_DATABASE === "compose";
export const container =
  !test && process.env.PERSONAL_AI_DATABASE === "container";
const suffix = process.env.TEST_RUN;
const local = process.env.PERSONAL_AI_DATA || resolve(".lab");
export const root = resolve(
  test
    ? suffix && /^[a-f0-9-]{36}$/.test(suffix)
      ? resolve(local, "test-" + suffix)
      : ".lab/test-app"
    : container
      ? ".lab/server"
      : compose
        ? ".lab/compose"
        : resolve(local, "app"),
);
mkdirSync(root, { recursive: true });
function secret(name: string) {
  const path = root + "/" + name;
  if (!existsSync(path))
    writeFileSync(path, randomBytes(32).toString("hex"), { flag: "wx" });
  return readFileSync(path, "utf8");
}
export const owner = secret("owner");
export const connection = {
  host: container ? "database" : "127.0.0.1",
  port: container
    ? 5432
    : nativeSmoke
      ? 55448
      : test
        ? 55443
        : compose
          ? 55444
          : 55442,
  user: "postgres",
  password: secret("password"),
  database: "postgres",
};
// The Compose crash test owns a separate, randomly named database.
if (test && process.env.COMPOSE_TRIAL === "1") {
  if (!suffix || !/^[a-f0-9-]{36}$/.test(suffix))
    throw Error("Missing test id");
  connection.database = "trial_" + suffix.replaceAll("-", "");
  connection.password = readFileSync(".lab/compose/password", "utf8");
  connection.port = 55444;
}
