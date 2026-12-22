import { randomUUID } from "node:crypto";

// Opaque login IDs can be stored in a review or run. Tokens never leave RAM.
export type Login = {
  token: string;
  expires: number;
  renewal?: { client: string; refresh: string };
};
const active = new Map<string, Login & { id: string }>();
export function session(revision: string) {
  return active.get(revision)?.id ?? null;
}
export function authenticated(revision: string) {
  const login = active.get(revision);
  return !!login && (login.expires > Date.now() || !!login.renewal);
}
export function forget(revision: string) {
  active.delete(revision);
}
export function remember(revision: string, login: Login) {
  active.set(revision, { ...login, id: randomUUID() });
}
export function parseLogin(value: unknown, client: string): Login | undefined {
  if (!value || typeof value !== "object") return;
  const { token_type, access_token, scope, expires_in, refresh_token } =
    value as Record<string, unknown>;
  if (
    typeof token_type !== "string" ||
    token_type.toLowerCase() !== "bearer" ||
    typeof access_token !== "string" ||
    !/^\S{1,8192}$/.test(access_token) ||
    (scope !== undefined &&
      scope !== "read" &&
      !(Array.isArray(scope) && scope.length === 1 && scope[0] === "read"))
  )
    return;
  if (
    expires_in !== undefined &&
    (typeof expires_in !== "number" ||
      !Number.isSafeInteger(expires_in) ||
      expires_in < 1 ||
      expires_in > 86400 * 31)
  )
    return;
  return {
    token: access_token,
    expires: Date.now() + Number(expires_in ?? 300) * 1000,
    renewal:
      typeof refresh_token === "string" && /^\S{1,8192}$/.test(refresh_token)
        ? { client, refresh: refresh_token }
        : undefined,
  };
}

// The caller serializes reads per integration. Never replay a provider call.
export async function tokenFor(revision: string, signal: AbortSignal) {
  const login = active.get(revision);
  if (!login) return;
  if (login.expires > Date.now() + 30000) return login.token;
  try {
    if (!login.renewal) {
      if (login.expires > Date.now()) return login.token;
      throw Error();
    }
    const { client, refresh } = login.renewal;
    const res = await fetch("https://api.linear.app/oauth/token", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: client,
        refresh_token: refresh,
      }),
    });
    if (!res.ok) throw Error();
    const next = parseLogin(await res.json(), client);
    if (!next?.renewal || signal.aborted || active.get(revision) !== login)
      throw Error();
    active.set(revision, { ...next, id: login.id });
    return next.token;
  } catch {
    if (active.get(revision) === login) forget(revision);
    throw Error("Sign in again before using this connection.");
  }
}
