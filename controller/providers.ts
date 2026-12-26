export const keyProviders = [
  "api-key",
  "anthropic",
  "gemini",
  "grok",
  "openrouter",
  "zen",
] as const;
export type KeyProvider = (typeof keyProviders)[number];
export function keyAuth(value: unknown): value is KeyProvider {
  return keyProviders.some((p) => p === value);
}
// Only known destinations. Model IDs and user input never select a URL.
export const chatEndpoints = {
  grok: "https://api.x.ai/v1",
  openrouter: "https://openrouter.ai/api/v1",
  zen: "https://opencode.ai/zen/v1",
  ollama: "http://127.0.0.1:11434/v1",
  compatible: "http://127.0.0.1:1234/v1",
};
export function loopback(value: unknown): value is "ollama" | "compatible" {
  return value === "ollama" || value === "compatible";
}
export type Provider = KeyProvider | "ollama" | "compatible";
export function validModel(id: unknown, nested = false): id is string {
  return (
    typeof id === "string" &&
    (nested
      ? /^(?=.{1,100}$)[-a-zA-Z0-9_.:]+(?:\/[-a-zA-Z0-9_.:]+)*$/
      : /^[-a-zA-Z0-9_.:]{1,100}$/
    ).test(id)
  );
}
export function fitsKey(p: KeyProvider, k: string) {
  if (p === "gemini") return googleKey(k);
  if (p === "grok") return /^xai-[\w-]{16,512}$/.test(k);
  if (p === "openrouter") return /^sk-or-v1-[\w-]{16,512}$/.test(k);
  if (p === "zen" && /^sk-(proj|svcacct|admin)-/.test(k)) return false;
  if (p === "anthropic") return /^sk-ant-[\w-]{12,508}$/.test(k);
  return /^sk-(?!ant-|or-)[\w-]{16,512}$/.test(k);
}
// A plan the person already pays for. Connecting it is the permission to use
// it, so it can do whatever a bot on this Mac's own model can.
export const onPlan = (auth: unknown) =>
  auth === "chatgpt" || auth === "claude";
// Costs nothing extra per message. An API key is billed for each one, so it is
// only used for messages the person sends themselves.
export const included = (auth: unknown) =>
  !auth || auth === "none" || onPlan(auth);
export const includedAuth = "('none','chatgpt','claude')";
// What answers a bot's messages, in the words people chose it by.
const models: Record<string, string> = {
  "qwen-0.5b": "Qwen 2.5 0.5B",
  "qwen-1.5b": "Qwen 2.5 1.5B",
  // How older messages were labelled: the newest of each kind back then.
  fable: "Claude Fable",
  opus: "Claude Opus",
  sonnet: "Claude Sonnet",
  haiku: "Claude Haiku",
};
// claude-opus-5-6 is what people call Claude Opus 5.6.
function claudeName(id: string) {
  const [, kind, version] =
    /^claude-([a-z]+)-(\d+(?:-\d{1,2})?)(?:-\d{8})?$/.exec(id) ?? [];
  return kind
    ? `Claude ${kind[0].toUpperCase()}${kind.slice(1)} ${version.replace("-", ".")}`
    : undefined;
}
export const modelName = (id?: string | null) =>
  !id
    ? ""
    : (models[id] ??
      claudeName(id) ??
      // OpenAI writes gpt-6.2-sol, and people say GPT-6.2 Sol.
      (/^gpt-/.test(id)
        ? "GPT" +
          id
            .slice(3)
            .replace(/-([a-z])/g, (_, first) => " " + first.toUpperCase())
        : id));
export const googleKey = (key: string) =>
  /^(?:AIza|AQ\.)[a-zA-Z0-9._-]{16,512}$/.test(key);
export function headers(
  provider: Provider,
  key: string,
): Record<string, string> {
  if (loopback(provider)) {
    if (key) throw Error("Unexpected credential");
    return {};
  }
  if (provider === "grok" || provider === "openrouter" || provider === "zen") {
    if (!fitsKey(provider, key)) throw Error("Wrong provider");
    return { authorization: "Bearer " + key };
  }
  if (/^(xai-|sk-or-)/.test(key)) throw Error("Wrong provider");
  if (provider === "gemini") {
    if (!googleKey(key)) throw Error("Wrong provider");
    return { "x-goog-api-key": key };
  }
  if (googleKey(key)) throw Error("Wrong provider");
  if (
    !keyAuth(provider) ||
    key.startsWith("sk-ant-") !== (provider === "anthropic")
  )
    throw Error("Wrong provider");
  return provider === "anthropic"
    ? { "x-api-key": key, "anthropic-version": "2023-06-01" }
    : { authorization: "Bearer " + key };
}

export class CatalogError extends Error {
  constructor(readonly reason: "access" | "limited" | "empty" | "unavailable") {
    super("Model catalog " + reason);
  }
}

// What a service calls its model, and what it says the model is good for.
export type Model = {
  id: string;
  name?: string;
  about?: string;
  // How long it can think before answering, and what it does unasked.
  efforts?: string[];
  usual?: string;
  // Levels of OpenAI's Trusted Access for Cyber this account has with it.
  cyber?: string[];
  // Still offered, but there is a newer one.
  older?: boolean;
};
export const isEffort = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z]{2,12}$/.test(value);
export const isCyber = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z_]{2,24}$/.test(value);
const words = (value: unknown, most: number) =>
  typeof value === "string" && value.trim() && !/[\p{Cc}]/u.test(value)
    ? value.trim().slice(0, most)
    : undefined;

// Cursors are opaque values. They never select a URL or supply request headers.
export class Catalog {
  constructor(private nested = false) {}
  private found = new Map<string, Model>();
  private cursors = new Set<string>();

  add(
    id: unknown,
    name?: unknown,
    about?: unknown,
    more: {
      efforts?: unknown;
      usual?: unknown;
      cyber?: unknown;
      older?: unknown;
    } = {},
  ) {
    if (!validModel(id, this.nested)) return;
    if (this.found.has(id)) return;
    const called = words(name, 60),
      note = words(about, 140),
      efforts = Array.isArray(more.efforts)
        ? [...new Set(more.efforts.filter(isEffort))].slice(0, 8)
        : [],
      cyber = Array.isArray(more.cyber)
        ? [...new Set(more.cyber.filter(isCyber))].slice(0, 6)
        : [];
    this.found.set(id, {
      id,
      ...(called && { name: called }),
      ...(note && { about: note }),
      ...(efforts.length > 1 && {
        efforts,
        ...(efforts.includes(more.usual as string) && {
          usual: more.usual as string,
        }),
      }),
      // Everyone has the standard level, so that alone is nothing to choose.
      ...(cyber.some((x) => x !== "standard") && { cyber }),
      ...(more.older === true && { older: true }),
    });
  }

  next(value: unknown) {
    if (value == null || value === "" || this.found.size >= 500) return;
    if (
      typeof value !== "string" ||
      value.length > 4096 ||
      this.cursors.has(value) ||
      this.cursors.size >= 31
    )
      throw new CatalogError("unavailable");
    this.cursors.add(value);
    return value;
  }

  // In the order the service lists them, unless that order means nothing.
  models(sorted = false) {
    if (!this.found.size) throw new CatalogError("empty");
    const all = [...this.found.values()].slice(0, 500);
    return sorted ? all.sort((a, b) => (a.id < b.id ? -1 : 1)) : all;
  }
}
// OpenAI lists everything it sells. These can't hold a written conversation.
const silent =
  /embedding|tts|whisper|dall-e|image|audio|realtime|moderation|transcribe|sora|babbage|davinci|-instruct|computer-use/;

export async function discover(provider: Provider, key: string) {
  const endpoint =
    provider === "api-key" || provider === "gemini" || provider === "anthropic"
      ? {
          gemini: "https://generativelanguage.googleapis.com/v1beta/models",
          anthropic: "https://api.anthropic.com/v1/models",
          "api-key": "https://api.openai.com/v1/models",
        }[provider]
      : chatEndpoints[provider] + "/models";
  const options = {
    headers: headers(provider, key),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  } as const;
  const catalog = new Catalog(provider === "openrouter" || loopback(provider));
  let cursor: string | undefined;
  do {
    const url = new URL(endpoint);
    if (cursor)
      url.searchParams.set(
        provider === "gemini" ? "pageToken" : "after_id",
        cursor,
      );
    const response = await fetch(url.href, options);
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new CatalogError(
        response.status === 401 || response.status === 403
          ? "access"
          : response.status === 429
            ? "limited"
            : "unavailable",
      );
    }
    const body = (await response.json()) as {
      data?: { id?: unknown; display_name?: unknown }[];
      models?: {
        name?: unknown;
        displayName?: unknown;
        supportedGenerationMethods?: unknown;
      }[];
      has_more?: boolean;
      last_id?: unknown;
      nextPageToken?: unknown;
    };
    if (provider === "gemini") {
      for (const row of body.models ?? []) {
        if (
          typeof row?.name === "string" &&
          Array.isArray(row.supportedGenerationMethods) &&
          row.supportedGenerationMethods.includes("generateContent")
        )
          catalog.add(row.name.replace(/^models\//, ""), row.displayName);
      }
      cursor = catalog.next(body.nextPageToken);
    } else {
      const skip =
        provider === "api-key"
          ? silent
          : /embedding|audio|tts|image|video|moderation|rerank|transcribe/i;
      for (const row of body.data ?? []) {
        if (provider !== "anthropic" && skip.test(String(row?.id))) continue;
        // Zen also lists families served through other protocols.
        if (
          provider === "zen" &&
          /^(claude-|gemini-|gpt-|o[134](?:-|$))/.test(String(row?.id))
        )
          continue;
        catalog.add(row?.id, row?.display_name);
      }
      if (provider === "anthropic" && body.has_more && !body.last_id)
        throw new CatalogError("unavailable");
      cursor = catalog.next(
        provider === "anthropic" && body.has_more ? body.last_id : null,
      );
    }
  } while (cursor);
  return catalog.models(true);
}
