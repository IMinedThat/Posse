import { randomUUID } from "node:crypto";

// Keys pasted for one bot's connection. They stay in memory until a restart.
// The random ID can be stored in a review or run. The key itself never is.
const active = new Map<string, { token: string; id: string }>();
export const session = (revision: string) => active.get(revision)?.id ?? null;
export const tokenFor = (revision: string) => active.get(revision)?.token;
export function forget(revision: string) {
  active.delete(revision);
}
export function remember(revision: string, token: string) {
  active.set(revision, { token, id: randomUUID() });
}
