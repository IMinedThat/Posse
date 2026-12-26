import {
  createHash,
  createPublicKey,
  randomBytes,
  randomUUID,
  verify,
} from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { ReplyError } from "./endings.ts";
import { sealed } from "./sealed.ts";
import { root } from "./workspace.ts";

// "Continue with ChatGPT" for apps on the person's own computer. OpenAI
// describes it at developers.openai.com/siwc/token-sharing-open-source. The
// person approves on OpenAI's page, and Posse gets a pass for their plan. It
// opens no chats and nothing else in the account.
const issuer = "https://auth.openai.com",
  resource = "https://api.openai.com/v1",
  plan = "chatgpt.tokens.use.direct";
export const callback = "/auth/callback";
type Pass = {
  access: string;
  refresh: string;
  scopes: string[];
  expires: number;
  // OpenAI refuses to renew a pass before this.
  early: number;
};
type Account = {
  // This Mac's name for itself. It says nothing about the person.
  host: string;
  // Posse's registration for one account. It is kept after signing out.
  client?: string;
  subject?: string;
  pass?: Pass;
};
const vault = sealed<Account>(root + "/chatgpt.enc", "chatgpt");
let current: Account | undefined, opening: Promise<Account> | undefined;
// A keychain that can't be opened right now is asked again next time, so a
// saved sign-in is never mistaken for a missing one and replaced.
function open() {
  opening ??= vault
    .load()
    .then((found) => (current = found ?? { host: "urn:uuid:" + randomUUID() }))
    .catch(() => {
      opening = undefined;
      throw new ReplyError(
        "signin",
        "Your ChatGPT sign-in couldn’t be opened from the Mac keychain. Try again.",
      );
    });
  return opening;
}
async function put(next: Account) {
  current = next;
  opening = Promise.resolve(next);
  await vault
    .save(next)
    .catch(() =>
      console.error("The ChatGPT sign-in lasts until Posse is restarted."),
    );
}

async function web(path: string, body?: Record<string, string>) {
  const response = await fetch(issuer + path, {
    method: body ? "POST" : "GET",
    body: body && new URLSearchParams(body),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  const text = await response.text();
  let data: Record<string, any> = {};
  try {
    data = JSON.parse(text) ?? {};
  } catch {}
  return { status: response.status, data };
}
const word = (value: unknown, max = 65536): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;
function parse(data: Record<string, any>, before?: Pass): Pass {
  const scopes = word(data.scope) ? data.scope.split(/\s+/) : before?.scopes;
  if (
    !word(data.access_token) ||
    !word(data.refresh_token) ||
    String(data.token_type).toLowerCase() !== "bearer" ||
    !(data.expires_in > 0 && data.expires_in <= 86400) ||
    !scopes
  )
    throw Error("Unexpected answer");
  return {
    access: data.access_token,
    refresh: data.refresh_token,
    scopes,
    expires: Date.now() + data.expires_in * 1000,
    early:
      typeof data.earliest_refresh_at === "number"
        ? data.earliest_refresh_at * 1000
        : 0,
  };
}
// Who signed in, checked against OpenAI's published keys.
async function identify(token: unknown, client: string, nonce: string) {
  if (!word(token)) throw Error("No identity");
  const [head, body, mark, extra] = token.split(".");
  const read = (part: string) =>
    JSON.parse(Buffer.from(part, "base64url").toString());
  const { alg, kid } = read(head),
    claims = read(body);
  const { data } = await web("/.well-known/jwks.json");
  const key = data.keys?.find?.((k: { kid?: string }) => k.kid === kid);
  if (!key || extra !== undefined || !["RS256", "ES256"].includes(alg))
    throw Error("Unknown key");
  const genuine = verify(
    "sha256",
    Buffer.from(head + "." + body),
    {
      key: createPublicKey({ key, format: "jwk" }),
      dsaEncoding: "ieee-p1363",
    },
    Buffer.from(mark, "base64url"),
  );
  const now = Date.now() / 1000,
    audience = [claims.aud].flat();
  if (
    !genuine ||
    claims.iss !== issuer ||
    !audience.includes(client) ||
    (audience.length > 1 && claims.azp !== client) ||
    claims.nonce !== nonce ||
    !(claims.exp > now - 30) ||
    !(claims.iat < now + 30) ||
    !word(claims.sub, 512)
  )
    throw Error("Unexpected identity");
  return claims.sub;
}

type Pending = {
  state: string;
  nonce: string;
  verifier: string;
  redirect: string;
  client?: string;
  expires: number;
};
let pending: Pending | undefined,
  finishing: Pending | undefined,
  trouble = "";
const waiting = () =>
  !!finishing || (!!pending && pending.expires > Date.now());
export async function loginState() {
  const account = await open().catch(() => undefined);
  return {
    direct: !!account?.pass?.scopes.includes(plan),
    signing: waiting(),
    trouble,
  };
}
export async function beginLogin(origin: string) {
  const account = await open();
  const secret = () => randomBytes(32).toString("base64url");
  // An earlier page stops working once a new one is opened.
  finishing = undefined;
  pending = {
    state: secret(),
    nonce: secret(),
    verifier: secret(),
    redirect: origin + callback,
    client: account.client,
    expires: Date.now() + 900000,
  };
  trouble = "";
  if (!account.client) await put(account);
  return (
    issuer +
    "/api/accounts/authorize?" +
    new URLSearchParams({
      client_id: account.client ?? "dynamic_agent_client",
      ...(!account.client && { agent_name_hint: "Posse" }),
      // Signed in before, but without letting Posse use the plan.
      ...(account.pass &&
        !account.pass.scopes.includes(plan) && { prompt: "consent" }),
      ext_agent_host_id: account.host,
      response_type: "code",
      redirect_uri: pending.redirect,
      scope: `openid profile email offline_access resource.invoke ${plan}`,
      resource,
      state: pending.state,
      nonce: pending.nonce,
      code_challenge_method: "S256",
      code_challenge: createHash("sha256")
        .update(pending.verifier)
        .digest("base64url"),
    })
  );
}
export function cancelLogin(reason = "") {
  pending = undefined;
  finishing = undefined;
  trouble = reason;
}
export async function finishLogin(query: URLSearchParams) {
  const attempt = pending;
  if (
    !attempt ||
    attempt.expires <= Date.now() ||
    query.get("state") !== attempt.state
  )
    return false;
  pending = undefined;
  // Consume the callback once, but keep the attempt cancellable until put.
  finishing = attempt;
  try {
    if (query.has("error")) {
      trouble = "That sign-in was cancelled. You can try again.";
      return false;
    }
    const client = query.get("client_id") ?? attempt.client,
      code = query.get("code");
    if (
      !word(client, 256) ||
      client === "dynamic_agent_client" ||
      (attempt.client && attempt.client !== client) ||
      !word(code, 4096)
    )
      throw Error("Incomplete registration");
    const { status, data } = await web("/api/accounts/oauth/token", {
      grant_type: "authorization_code",
      client_id: client,
      code,
      code_verifier: attempt.verifier,
      redirect_uri: attempt.redirect,
      resource,
    });
    if (finishing !== attempt) return false;
    if (status !== 200) throw Error("Refused");
    const subject = await identify(data.id_token, client, attempt.nonce);
    const account = await open();
    if (finishing !== attempt) return false;
    if (account.subject && account.subject !== subject) {
      // Each account has its own registration, so this one starts afresh.
      await put({ host: account.host });
      if (finishing !== attempt) return false;
      trouble =
        "That’s a different ChatGPT account than before. Press Continue with ChatGPT once more to use it.";
      return false;
    }
    const pass = parse(data);
    await put({ host: account.host, client, subject, pass });
    if (finishing !== attempt) return false;
    if (pass.scopes.includes(plan)) return true;
    trouble =
      "You signed in, but didn’t let Posse use your plan. Continue with ChatGPT again and allow it.";
    return false;
  } catch {
    if (finishing === attempt)
      trouble = "ChatGPT didn’t finish that sign-in. Try again.";
    return false;
  } finally {
    if (finishing === attempt) finishing = undefined;
  }
}

const signedOut = () =>
  new ReplyError(
    "signin",
    "ChatGPT is signed out. Sign in again in Settings, under Accounts.",
  );
let renewing: Promise<string> | undefined;
// A refresh token works once, so only one renewal runs at a time.
export async function accessToken(refused?: string) {
  const { pass } = await open();
  if (!pass?.scopes.includes(plan)) throw signedOut();
  if (pass.access !== refused && pass.expires > Date.now() + 60000)
    return pass.access;
  if (pass.early > Date.now() && pass.expires > Date.now()) return pass.access;
  return (renewing ??= renew(pass).finally(() => (renewing = undefined)));
}
async function renew(pass: Pass) {
  const { client } = current!;
  const later = new ReplyError(
    "busy",
    "ChatGPT couldn’t renew your sign-in right now. Check your internet, then try again.",
  );
  const { status, data } = await web("/api/accounts/oauth/token", {
    grant_type: "refresh_token",
    client_id: client!,
    refresh_token: pass.refresh,
    resource,
  }).catch(() => {
    throw later;
  });
  // Signing out or in again meanwhile wins over this answer.
  if (current?.pass !== pass) throw signedOut();
  if (status === 200)
    try {
      const next = parse(data, pass);
      await put({ ...current, pass: next });
      return next.access;
    } catch {
      // The old pass is used up, so it can't be tried again.
      await put({ ...current, pass: undefined });
      throw signedOut();
    }
  const code = typeof data.error === "string" ? data.error : data.error?.code;
  if (
    /^(?:invalid_grant|invalid_refresh_token|token_expired|refresh_token_(?:expired|invalidated|reused))$/.test(
      code,
    )
  ) {
    await put({ ...current, pass: undefined });
    throw signedOut();
  }
  throw later;
}
export async function endLogin() {
  cancelLogin();
  const account = await open();
  const { pass, client } = account;
  if (!pass) return;
  await put({ ...account, pass: undefined });
  for (const wait of [0, 500]) {
    await delay(wait);
    try {
      const { data } = await web("/.well-known/openid-configuration");
      const url = new URL(data.revocation_endpoint);
      if (url.origin !== issuer) break;
      const { status } = await web(url.pathname, {
        token: pass.refresh,
        token_type_hint: "refresh_token",
        client_id: client!,
      });
      if (status === 200) return;
    } catch {}
  }
  trouble =
    "Signed out here, but ChatGPT didn’t confirm it. You can also disconnect Posse in ChatGPT’s settings.";
}
