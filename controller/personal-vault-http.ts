import type { IncomingMessage } from "node:http";
import type { vaultRoute } from "./personal-vault-live.ts";

// Keep malformed JSON (which could contain credentials) away from logs.
export async function vaultHttp(
  req: IncomingMessage,
  owner: boolean,
  route: typeof vaultRoute,
) {
  if (
    !owner ||
    req.method !== "POST" ||
    req.headers["x-posse-protocol"] !== "3"
  )
    return { status: 403, body: {} };
  try {
    let raw = "";
    req.setEncoding("utf8");
    for await (const part of req) {
      raw += part;
      if (raw.length > 2100000)
        return { status: 413, body: { error: "Choose a smaller file." } };
    }
    const input = JSON.parse(raw);
    const result = await route(input);
    // Only the native lock request uses this acknowledgement. A generic
    // success response from an older controller never counts as confirmation.
    if (input?.op === "lock" && input.ack === true) {
      const confirmed =
        result.status === 200 &&
        (result.body as { locked?: boolean } | null)?.locked === true;
      return { status: confirmed ? 204 : 503, body: {} };
    }
    return result;
  } catch {
    return { status: 400, body: { error: "Check the vault request." } };
  }
}
