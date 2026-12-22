import { parseLogin, type Login } from "./tool-session.ts";
import { randomBytes, createHash } from "node:crypto";
export const linear = "https://mcp.linear.app/mcp/readonly";
const random = () => randomBytes(32).toString("base64url");
type Grant = {
  bot: string;
  key: string;
  generation: number;
  state: string;
  verifier: string;
  client: string;
  redirect: string;
  expires: number;
  login?: Login;
};
const grants = new Map<string, Grant>();
export function revokeLinear(bot: string, account?: string) {
  for (const [key, g] of grants)
    if (
      g.bot === bot &&
      (account === undefined || g.key === JSON.stringify([bot, account]))
    )
      grants.delete(key);
}
export function beginLinear(
  bot: string,
  generation: number,
  origin: string,
  account = "",
) {
  if (typeof account !== "string" || account.length > 40) return;
  const key = JSON.stringify([bot, account.trim()]);
  const client = process.env.PAI_LINEAR_CLIENT_ID;
  if (!client || !/^[a-zA-Z0-9_-]{4,150}$/.test(client)) return;
  const grant: Grant = {
    bot,
    key,
    generation,
    state: random(),
    verifier: random(),
    client,
    redirect: origin + "/oauth/linear",
    expires: Date.now() + 300000,
  };
  grants.set(key, grant);
  const timer = setTimeout(() => {
    if (grants.get(key) === grant) grants.delete(key);
  }, 300000);
  timer.unref();
  return (
    "https://linear.app/oauth/authorize?" +
    new URLSearchParams({
      response_type: "code",
      client_id: client,
      redirect_uri: grant.redirect,
      scope: "read",
      state: grant.state,
      code_challenge: createHash("sha256")
        .update(grant.verifier)
        .digest("base64url"),
      code_challenge_method: "S256",
    })
  );
}
export async function finishLinear(query: URLSearchParams) {
  const grant = [...grants.values()].find(
    (g) => g.state && g.state === query.get("state"),
  );
  if (!grant || grant.expires <= Date.now()) return false;
  grant.state = "";
  const code = query.get("code");
  if (!code || code.length > 2048 || query.has("error")) return false;
  try {
    const res = await fetch("https://api.linear.app/oauth/token", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: grant.client,
        redirect_uri: grant.redirect,
        code_verifier: grant.verifier,
      }),
    });
    if (!res.ok) return false;
    const login = parseLogin(await res.json(), grant.client);
    if (
      grants.get(grant.key) !== grant ||
      grant.expires <= Date.now() ||
      !login
    )
      return false;
    grant.login = login;
    return true;
  } catch {
    return false;
  }
}
export function linearLogin(
  bot: string,
  generation: number,
  url: string,
  consume = false,
  account = "",
) {
  const key = JSON.stringify([bot, account]);
  const grant = grants.get(key);
  if (
    url !== linear ||
    !grant ||
    grant.generation !== generation ||
    !grant.login ||
    grant.login.expires <= Date.now() ||
    Date.now() >= grant.expires
  )
    return;
  if (consume) grants.delete(key);
  return grant.login;
}

export function linearToken(...args: Parameters<typeof linearLogin>) {
  return linearLogin(...args)?.token;
}
