import { createHash, randomBytes, randomUUID } from "node:crypto";
import { ConnectionError } from "./native.ts";
import { listed, type Listing } from "./official.ts";
import { endpoint, pinned, inspect } from "./remote.ts";
import { sealed } from "./sealed.ts";
import { root } from "./workspace.ts";

// Signing in to a service from the library. The person approves on the
// service's own page and Posse only ever sees the pass it hands back. Bots
// never see that either: Posse makes each approved call for them.
type Saved = {
  id: string;
  url: string;
  label: string;
  client: string;
  secret?: string;
  renewAt: string;
  resource: string;
  revokeAt?: string;
  token: string;
  expires: number;
  refresh?: string;
};
const slot = (url: string, label: string) => JSON.stringify([url, label]);
const saved = new Map<string, Saved>();

const vault = sealed<Saved[]>(root + "/accounts.enc", "library");
export async function loadAccounts() {
  try {
    for (const row of (await vault.load()) ?? []) {
      // Older versions saved an unspecified lifetime as Infinity, encoded as null.
      if (row.expires === null) row.expires = Number.MAX_SAFE_INTEGER;
      saved.set(slot(row.url, row.label), row);
    }
  } catch {
    console.error("Saved sign-ins could not be opened. Sign in again.");
  }
}
const persist = () =>
  vault
    .save([...saved.values()])
    .catch(() =>
      console.error("This sign-in could not be saved and lasts until restart."),
    );

async function web(
  raw: string,
  body?: Record<string, unknown> | URLSearchParams,
) {
  const url = endpoint(raw);
  const send = await pinned(url);
  const form = body instanceof URLSearchParams;
  const response = await send(
    url.pathname,
    AbortSignal.timeout(14000),
    {
      accept: "application/json",
      ...(body && {
        "content-type": form
          ? "application/x-www-form-urlencoded"
          : "application/json",
      }),
    },
    body && (form ? String(body) : JSON.stringify(body)),
  );
  let text = "";
  response.setEncoding("utf8");
  for await (const part of response) {
    text += part;
    if (text.length > 200000) throw Error("Too large");
  }
  let data: Record<string, any> = {};
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: response.statusCode!, data };
}
const bare = (url: unknown) => String(url).replace(/\/$/, "");
async function first(urls: string[]) {
  for (const url of urls) {
    const { status, data } = await web(url);
    if (status === 200) return data;
  }
  return {};
}
async function discover(entry: Listing) {
  const service = new URL(entry.url),
    issuer = new URL(entry.account!.issuer);
  const known = "/.well-known/oauth-protected-resource";
  const about = await first([
    service.origin + known + bare(service.pathname),
    service.origin + known,
  ]);
  const path = bare(issuer.pathname);
  const server = await first([
    issuer.origin + "/.well-known/oauth-authorization-server" + path,
    issuer.origin + path + "/.well-known/openid-configuration",
  ]);
  if (
    !about.authorization_servers?.some?.(
      (s: unknown) => bare(s) === bare(issuer.href),
    ) ||
    typeof about.resource !== "string" ||
    new URL(about.resource).origin !== service.origin ||
    bare(server.issuer) !== bare(issuer.href) ||
    !server.code_challenge_methods_supported?.includes?.("S256") ||
    typeof server.registration_endpoint !== "string"
  )
    throw Error("Unexpected sign-in setup");
  return {
    resource: about.resource,
    issuer: server.issuer as string,
    named: server.authorization_response_iss_parameter_supported === true,
    authorize: endpoint(server.authorization_endpoint).href,
    token: endpoint(server.token_endpoint).href,
    register: endpoint(server.registration_endpoint).href,
    revoke:
      typeof server.revocation_endpoint === "string"
        ? endpoint(server.revocation_endpoint).href
        : undefined,
  };
}

type Pending = {
  entry: Listing;
  label: string;
  client: string;
  secret?: string;
  verifier: string;
  redirect: string;
  expires: number;
  setup: Awaited<ReturnType<typeof discover>>;
};
const waiting = new Map<string, Pending>();
const clients = new Map<string, string>();
export async function beginSignIn(
  url: string,
  label: string,
  origin: string,
  credential?: string,
) {
  const entry = listed(url);
  if (!entry?.account)
    throw new ConnectionError("This service doesn’t have a sign-in page.");
  const redirect = origin + "/oauth/connect";
  if (entry.account.method === "github") {
    if (
      typeof credential !== "string" ||
      !/^github_pat_[a-zA-Z0-9_]{20,255}$/.test(credential)
    )
      throw new ConnectionError("Enter a fine-grained GitHub token.");
    await inspect(url, AbortSignal.timeout(25000), credential).catch(() => {
      throw new ConnectionError(
        "GitHub did not return read-only tools. Check the token, organization policy and connection.",
      );
    });
    saved.set(slot(url, label), {
      id: randomUUID(),
      url,
      label,
      client: "",
      resource: url,
      renewAt: "",
      token: credential,
      expires: Number.MAX_SAFE_INTEGER,
    });
    await persist();
    return "";
  }
  const google = entry.account.method === "google";
  let webClient;
  if (google) {
    try {
      webClient = JSON.parse(credential ?? "").web;
    } catch {}
    if (
      !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) ||
      !webClient ||
      typeof webClient.client_id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,200}\.apps\.googleusercontent\.com$/.test(
        webClient.client_id,
      ) ||
      !pass(webClient.client_secret) ||
      !Array.isArray(webClient.redirect_uris) ||
      !webClient.redirect_uris.includes(redirect)
    )
      throw new ConnectionError(
        "Use a Google Web application client JSON with this authorized redirect URI: " +
          redirect,
      );
  }
  try {
    const setup = google
      ? {
          issuer: entry.account.issuer,
          authorize: "https://accounts.google.com/o/oauth2/v2/auth",
          token: "https://oauth2.googleapis.com/token",
          register: "",
          resource: url,
          named: false,
          revoke: undefined,
        }
      : await discover(entry);
    const name = JSON.stringify([setup.register, redirect]);
    let client: string | undefined = webClient?.client_id ?? clients.get(name);
    if (!client) {
      const { status, data } = await web(setup.register, {
        client_name: "Posse",
        redirect_uris: [redirect],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: entry.account.scope,
      });
      if (
        ![200, 201].includes(status) ||
        typeof data.client_id !== "string" ||
        !/^[\x21-\x7e]{1,2048}$/.test(data.client_id) ||
        (data.token_endpoint_auth_method ?? "none") !== "none"
      )
        throw Error("Registration refused");
      client = data.client_id as string;
      clients.set(name, client);
    }
    const state = randomBytes(32).toString("base64url"),
      verifier = randomBytes(32).toString("base64url");
    // One sign-in at a time for each account. An older page stops working.
    for (const [key, old] of waiting)
      if (
        old.expires <= Date.now() ||
        (old.entry.url === url && old.label === label)
      )
        waiting.delete(key);
    waiting.set(state, {
      entry,
      label,
      client,
      secret: webClient?.client_secret,
      verifier,
      redirect,
      setup,
      expires: Date.now() + 600000,
    });
    // A cancelled browser flow may never return. Drop its verifier and
    // client secret even if nobody starts another sign-in.
    setTimeout(() => waiting.delete(state), 600000).unref();
    return (
      setup.authorize +
      "?" +
      new URLSearchParams({
        response_type: "code",
        client_id: client,
        redirect_uri: redirect,
        scope: entry.account.scope,
        state,
        code_challenge: createHash("sha256")
          .update(verifier)
          .digest("base64url"),
        code_challenge_method: "S256",
        ...(google
          ? { access_type: "offline", prompt: "consent" }
          : { resource: setup.resource }),
      })
    );
  } catch {
    throw new ConnectionError(
      `${entry.name} didn’t open its sign-in page. It may be down, or it may not accept Posse yet. Try again later.`,
    );
  }
}
const pass = (value: unknown): value is string =>
  typeof value === "string" && /^[\x21-\x7e]{1,8192}$/.test(value);
function parse(data: Record<string, any>) {
  const { token_type, access_token, refresh_token, expires_in } = data;
  if (String(token_type).toLowerCase() !== "bearer" || !pass(access_token))
    throw Error("Unexpected answer");
  return {
    token: access_token,
    refresh: pass(refresh_token) ? refresh_token : undefined,
    expires:
      Number.isFinite(expires_in) && expires_in > 0
        ? Date.now() + expires_in * 1000
        : Number.MAX_SAFE_INTEGER,
  };
}
export async function finishSignIn(query: URLSearchParams) {
  const state = query.get("state") ?? "";
  const grant = waiting.get(state);
  waiting.delete(state);
  const code = query.get("code");
  if (
    !grant ||
    grant.expires <= Date.now() ||
    !code ||
    code.length > 4096 ||
    query.has("error") ||
    (query.has("iss") || grant.setup.named
      ? bare(query.get("iss")) !== bare(grant.setup.issuer)
      : false)
  )
    return;
  const { entry, label, client, setup } = grant;
  try {
    const { status, data } = await web(
      setup.token,
      new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: client,
        redirect_uri: grant.redirect,
        code_verifier: grant.verifier,
        ...(grant.secret
          ? { client_secret: grant.secret }
          : { resource: setup.resource }),
      }),
    );
    if (
      status !== 200 ||
      (grant.secret &&
        (!pass(data.refresh_token) || data.scope !== entry.account!.scope))
    )
      return;
    saved.set(slot(entry.url, label), {
      id: randomUUID(),
      url: entry.url,
      label,
      client,
      secret: grant.secret,
      renewAt: setup.token,
      revokeAt: setup.revoke,
      resource: setup.resource,
      ...parse(data),
    });
    await persist();
    return entry.name;
  } catch {
    return;
  }
}
export const signedIn = (url: string, label = "") =>
  saved.get(slot(url, label))?.id ?? null;
export const accounts = () =>
  [...saved.values()].map(({ url, label }) => ({ url, label }));

const renewing = new Map<string, Promise<string>>();
export async function accountToken(url: string, label = "") {
  const key = slot(url, label);
  const row = saved.get(key);
  if (!row) return;
  if (row.expires > Date.now() + 30000) return row.token;
  const busy = renewing.get(key);
  if (busy) return busy;
  const work = renew(key, row).finally(() => renewing.delete(key));
  renewing.set(key, work);
  return work;
}
async function renew(key: string, row: Saved) {
  const again = new ConnectionError(
    `Sign in to ${listed(row.url)?.name ?? "this service"} again to continue.`,
  );
  if (row.refresh) {
    let answer;
    try {
      answer = await web(
        row.renewAt,
        new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: row.refresh,
          client_id: row.client,
          ...(row.secret
            ? { client_secret: row.secret }
            : { resource: row.resource }),
        }),
      );
    } catch {
      throw new ConnectionError(
        "The service did not respond. Check your internet, then try again.",
      );
    }
    // Signing out or in again meanwhile wins over this answer.
    if (saved.get(key) !== row) throw again;
    if (answer.status >= 500)
      throw new ConnectionError("The service is busy. Try again shortly.");
    if (answer.status === 200) {
      const next = { ...row, ...parse(answer.data) };
      next.refresh ??= row.refresh;
      saved.set(key, next);
      await persist();
      return next.token;
    }
  }
  if (saved.get(key) === row) {
    saved.delete(key);
    await persist();
  }
  throw again;
}
// The service refused the pass before its time. Renew it on the next try.
export function expireAccount(url: string, label = "") {
  const row = saved.get(slot(url, label));
  if (row) row.expires = 0;
}
export async function signOut(url: string, label = "") {
  for (const [key, grant] of waiting)
    if (grant.entry.url === url && grant.label === label) waiting.delete(key);
  const row = saved.get(slot(url, label));
  if (!row) return;
  saved.delete(slot(url, label));
  await persist();
  if (row.revokeAt)
    await web(
      row.revokeAt,
      new URLSearchParams({
        token: row.refresh ?? row.token,
        client_id: row.client,
      }),
    ).catch(() => {});
}
