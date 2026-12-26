import { registerHooks } from "node:module";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { after } from "node:test";

// Substitute only the requested dependencies before importing the controller.
export function isolate(...modules: string[]) {
  const dir = mkdtempSync(tmpdir() + "/posse-runtime-");
  process.env.PERSONAL_AI_DATA = dir;
  process.env.TEST_WORKSPACE = "1";
  process.env.TEST_RUN = randomUUID();
  delete process.env.TEST_KEYCHAIN;
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (modules.includes(name))
        return { shortCircuit: true, url: import.meta.url };
      return next(name, context);
    },
  });
  after(() => {
    hooks.deregister();
    rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

// No database connections. Let each test supply the rows and commit outcome.
export const pool = {
  query: async (
    _sql: string,
    _params: unknown[],
  ): Promise<{ rowCount: number; rows: object[] }> => {
    throw Error("Unexpected query");
  },
  commit: async () => {},
};
export async function transaction(fn: (c: typeof pool) => Promise<unknown>) {
  const result = await fn(pool);
  await pool.commit();
  return result;
}
export function connectedApps() {
  throw Error("Unexpected app call");
}

// An in-memory Keychain for exercising the real sealed-file round trip.
export const keychain = new Map<string, string>();
export const usable = () => true;
export async function keep(_drawer: string, name: string, value: string) {
  keychain.set(name, value);
}
export async function look(_drawer: string, name: string) {
  if (keychain.get(name) === "locked") throw Error("Locked");
  return keychain.get(name) ?? null;
}
export async function discard(_drawer: string, name: string) {
  keychain.delete(name);
}

// A native engine that only talks to the per-read loopback server.
export function create(
  _engine: string,
  _home: string,
  base: string,
  _binding: unknown,
  emit: (event: { kind: string }) => void,
) {
  const post = async (body: object) => {
    const response = await fetch(base + "/chat/completions", {
      method: "POST",
      body: JSON.stringify(body),
    });
    await response.text();
  };
  return {
    async open() {},
    async close() {},
    async send() {
      await post({ tools: [{ name: "mcp__notes__sample" }] });
      await post({ messages: [{ role: "tool", content: "night 🌙" }] });
      emit({ kind: "done" });
    },
  };
}
