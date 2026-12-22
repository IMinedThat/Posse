export type Provider = "api-key" | "anthropic" | "gemini";
export function keyAuth(value: unknown): value is Provider {
  return value === "gemini" || value === "api-key" || value === "anthropic";
}
export const googleKey = (key: string) =>
  /^(?:AIza|AQ\.)[a-zA-Z0-9._-]{16,512}$/.test(key);
export function headers(
  provider: Provider,
  key: string,
): Record<string, string> {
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

// Cursors are opaque values. They never select a URL or supply request headers.
export class Catalog {
  private ids = new Set<string>();
  private cursors = new Set<string>();

  add(id: unknown) {
    if (typeof id === "string" && /^[-a-zA-Z0-9_.:]{1,100}$/.test(id))
      this.ids.add(id);
  }

  next(value: unknown) {
    if (value == null || value === "" || this.ids.size >= 500) return;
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

  models() {
    if (!this.ids.size) throw new CatalogError("empty");
    return [...this.ids].sort().slice(0, 500);
  }
}

export async function discover(provider: Provider, key: string) {
  const endpoint = {
    gemini: "https://generativelanguage.googleapis.com/v1beta/models",
    anthropic: "https://api.anthropic.com/v1/models",
    "api-key": "https://api.openai.com/v1/models",
  }[provider];
  const options = {
    headers: headers(provider, key),
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  } as const;
  const catalog = new Catalog();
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
      data?: { id?: unknown }[];
      models?: { name?: unknown; supportedGenerationMethods?: unknown }[];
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
          catalog.add(row.name.replace(/^models\//, ""));
      }
      cursor = catalog.next(body.nextPageToken);
    } else {
      for (const row of body.data ?? []) catalog.add(row?.id);
      if (provider === "anthropic" && body.has_more && !body.last_id)
        throw new CatalogError("unavailable");
      cursor = catalog.next(
        provider === "anthropic" && body.has_more ? body.last_id : null,
      );
    }
  } while (cursor);
  return catalog.models();
}
