import { listed } from "./official.ts";
import { googleRead } from "./google-read.ts";
import { resolve4 } from "node:dns/promises";
import { request } from "node:https";
import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import ip from "ipaddr.js";
import { ConnectionError, digest } from "./native.ts";
import { trouble } from "./app-results.ts";

export const changed =
  "This tool changed since you added it. Choose Update to use the new version.";
export function endpoint(raw: string) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new ConnectionError("Enter an HTTPS server URL.");
  }
  if (
    raw.length > 400 ||
    u.protocol !== "https:" ||
    u.port ||
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !u.hostname.includes(".") ||
    isIP(u.hostname) ||
    !/^[a-z0-9.-]+$/.test(u.hostname) ||
    u.hostname.endsWith(".") ||
    u.hostname.endsWith(".local") ||
    u.hostname.endsWith(".localhost")
  )
    throw new ConnectionError(
      "Use a public HTTPS hostname without credentials, a query, or a custom port.",
    );
  return u;
}
export function publicAddress(address: string) {
  return (
    isIP(address) === 4 &&
    ip.parse(address).range() === "unicast" &&
    address !== "168.63.129.16"
  );
}
export type RemoteTool = {
  name: string;
  description: string;
  inputSchema: object;
  fingerprint: string;
  // How connections added before December 2026 remember a tool.
  former: string;
};
// Resolves the host once, refuses private networks and never follows a
// redirect, so a public name can't lead back into this computer or network.
export async function pinned(url: URL) {
  const addresses = await resolve4(url.hostname);
  if (!addresses.length || !addresses.every(publicAddress))
    throw new ConnectionError(
      "Private and reserved networks are blocked. Choose a public HTTPS endpoint.",
    );
  return (
    path: string,
    signal: AbortSignal,
    headers: Record<string, string>,
    body?: string,
  ) =>
    new Promise<import("node:http").IncomingMessage>((ok, fail) => {
      const req = request(
        {
          hostname: addresses[0],
          servername: url.hostname,
          port: 443,
          method: body === undefined ? "GET" : "POST",
          path,
          agent: false,
          signal,
          headers: { Host: url.hostname, ...headers },
        },
        ok,
      );
      req.on("error", fail);
      req.end(body);
    });
}
// The service refused the credential, so signing in again may help.
export class AccessError extends ConnectionError {}
// "This service" becomes its name once the person sees it.
const busy =
  "This service limits how often it can be used, and that limit is reached. Try again later.";
const down = "This service has a problem on its side. Try again later.";
export function refusal(said: unknown) {
  const text = (typeof said === "string" ? said : "")
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    .trim();
  return new ConnectionError(
    /rate.?limit|too many requests|\b429\b|quota|free (?:plan|tier|limit)/i.test(
      text,
    )
      ? busy
      : /\b50[0-4]\b|internal (?:server )?error|(?:service|temporarily|currently) unavailable|bad gateway/i.test(
            text,
          )
        ? down
        : text
          ? `This service couldn’t do that. It said: “${text.length > 200 ? text.slice(0, 199).trimEnd() + "…" : text}”`
          : "This service couldn’t do that. Check what you asked for and try again.",
  );
}

// Whether a tool still does what was approved. Publishers reword their help
// text often, and that text never reaches a bot. A different name, input or
// read-only mark needs a new look.
const wording = ["title", "description", "examples", "$comment"];
export function shape(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(shape);
  if (!schema || typeof schema !== "object") return schema;
  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key]) => !wording.includes(key))
      .map(([key, value]) => [
        key,
        ["properties", "$defs", "definitions"].includes(key) &&
        value &&
        typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value).map(([name, v]) => [name, shape(v)]),
            )
          : ["enum", "const", "default", "required"].includes(key)
            ? value
            : shape(value),
      ]),
  );
}
export const approved = (tool: RemoteTool, pin: string) =>
  pin === tool.fingerprint || pin === tool.former;

// The first part of an answer that says no, only to tell the reasons apart.
async function start(response: import("node:http").IncomingMessage) {
  let text = "";
  try {
    response.setEncoding("utf8");
    for await (const part of response) {
      text += part;
      if (text.length > 20000) break;
    }
  } catch {}
  response.destroy();
  return text.slice(0, 20000);
}
export async function inspect(
  raw: string,
  signal: AbortSignal,
  bearer?: string,
) {
  if (
    bearer !== undefined &&
    (typeof bearer !== "string" || !/^[\x21-\x7e]{10,8192}$/.test(bearer))
  )
    throw new ConnectionError("Enter a valid server credential.");
  const url = endpoint(raw);
  const send = await pinned(url);
  const entry = listed(raw);
  if (entry?.account?.method === "google") {
    if (!bearer) throw new AccessError("Sign in to Google first.");
    return googleRead(entry, async (suffix = "", params = {}) => {
      const response = await send(
        url.pathname + suffix + "?" + new URLSearchParams(params),
        AbortSignal.any([signal, AbortSignal.timeout(20000)]),
        { Authorization: "Bearer " + bearer, accept: "application/json" },
      );
      const status = response.statusCode;
      if (status !== 200) {
        const said = await start(response);
        if (status === 401) throw new AccessError("Reconnect Google.");
        const why = trouble(said, status);
        if (why === "limit") throw refusal("quota");
        if (status === 403)
          throw /SERVICE_DISABLED|accessNotConfigured/.test(said)
            ? new ConnectionError(
                `Turn on the ${entry.name} API in your Google Cloud project, then try again.`,
              )
            : new ConnectionError(
                why === "scope"
                  ? "Google didn’t allow this, because the sign-in is missing a permission. Sign out and in again, and allow everything Google asks for."
                  : "Google didn’t allow this. Check that this account can open it, and whether an administrator blocks it.",
              );
        if (status! >= 500)
          throw new ConnectionError(
            "Google has a problem on its side. Try again later.",
          );
        throw new ConnectionError(
          "Google could not read this. Check the ID, access and inputs, then retry.",
        );
      }
      let body = "";
      response.setEncoding("utf8");
      for await (const chunk of response) {
        body += chunk;
        if (body.length > 4000000)
          throw new ConnectionError(
            "Google returned too much data. Try a smaller selection.",
          );
      }
      if (body.includes(bearer))
        throw new ConnectionError("Credential in response. Revoke access.");
      return JSON.parse(body);
    });
  }
  let session = "",
    version = "2025-03-26",
    seq = 0;
  async function rpc(method: string, params: object, notification = false) {
    const id = notification ? undefined : ++seq;
    // A search can take a while. Saying hello shouldn't.
    const patience = method === "tools/call" ? 45000 : 14000;
    const response = await send(
      url.pathname,
      AbortSignal.any([signal, AbortSignal.timeout(patience)]),
      {
        ...(bearer
          ? url.hostname === "mcp.composio.dev"
            ? { "x-api-key": bearer }
            : { Authorization: "Bearer " + bearer }
          : {}),
        ...(entry?.account?.method === "github"
          ? {
              "X-MCP-Tools":
                "search_repositories,search_issues,search_pull_requests,issue_read,pull_request_read,get_file_contents",
            }
          : {}),
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-protocol-version": version,
        ...(session ? { "mcp-session-id": session } : {}),
      },
      JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    );
    const status = response.statusCode!;
    if (status < 200 || status >= 300) {
      response.destroy();
      if (status === 401)
        throw new AccessError(
          "Check the credential and read permissions for this server.",
        );
      // It took the credential and still said no. Throwing the sign-in away
      // wouldn't help, so it is kept, and other actions go on working.
      if (status === 403)
        throw new ConnectionError(
          "This service didn’t allow this. Check what the sign-in or token may read there, and whether an administrator blocks it. To change that, sign out and in again.",
        );
      throw new ConnectionError(
        status >= 300 && status < 400
          ? "Redirect blocked. Enter the final HTTPS URL."
          : status === 429
            ? busy
            : status >= 500
              ? down
              : "The server did not accept MCP. Check its URL and availability.",
      );
    }
    if (notification) {
      response.destroy();
      return;
    }
    if (method === "initialize")
      session = String(response.headers["mcp-session-id"] ?? "");
    let text = "";
    response.setEncoding("utf8");
    for await (const chunk of response) {
      text += chunk;
      if (text.length > 1000000)
        throw new ConnectionError("The response was too large.");
      if (response.headers["content-type"]?.startsWith("text/event-stream")) {
        const events = text.split(/\r?\n\r?\n/);
        text = events.pop()!;
        for (const event of events) {
          const lines = event
            .split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5));
          if (!lines.length) continue;
          const data = JSON.parse(lines.join("\n"));
          if (data.id === id && data.error)
            throw refusal(clean(data.error).message);
          if (data.id === id && data.result) return clean(data.result);
        }
      }
    }
    const parsed = JSON.parse(text);
    if (parsed.id === id && parsed.error)
      throw refusal(clean(parsed.error).message);
    if (parsed.id !== id || !parsed.result)
      throw new ConnectionError(
        "The server rejected the request. Check the tool inputs.",
      );
    return clean(parsed.result);
  }
  function clean(value: any) {
    if (bearer && JSON.stringify(value).includes(bearer))
      throw new ConnectionError(
        "The server echoed a credential. Revoke the token.",
      );
    return value;
  }
  const init = await rpc("initialize", {
    protocolVersion: version,
    capabilities: {},
    clientInfo: { name: "Posse", version: "0.1" },
  });
  if (
    !["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"].includes(
      init.protocolVersion,
    )
  )
    throw new ConnectionError("Unsupported MCP protocol version.");
  version = init.protocolVersion;
  await rpc("notifications/initialized", {}, true);
  const list = await rpc("tools/list", {});
  const tools: RemoteTool[] = [];
  for (const t of list.tools) {
    if (
      t.annotations?.readOnlyHint !== true ||
      t.annotations?.destructiveHint === true ||
      !/^[a-zA-Z0-9_-]{1,60}$/.test(t.name) ||
      t.inputSchema?.type !== "object"
    )
      continue;
    if (
      JSON.stringify(t.inputSchema).length > 12000 ||
      tools.some((x) => x.name === t.name)
    )
      continue;
    tools.push({
      name: t.name,
      description: String(t.description ?? "").slice(0, 240),
      inputSchema: t.inputSchema,
      fingerprint: digest(JSON.stringify([t.name, shape(t.inputSchema)])),
      former: digest(JSON.stringify(t)),
    });
    if (tools.length === 40) break;
  }
  if (!tools.length)
    throw new ConnectionError(
      "No compatible tools marked read-only were found. Check the server’s tool list.",
    );
  return {
    tools,
    call: (name: string, args: object) =>
      rpc("tools/call", { name, arguments: args }),
  };
}

export const words = (response: any): string =>
  (Array.isArray(response?.content) ? response.content : [])
    .filter((part: any) => part.type === "text")
    .map((part: any) => part.text)
    .join("\n");

// The app pins the destination and rejects redirects, which the generic native clients
// cannot guarantee for arbitrary hosts. Only this one approved call can pass.
export async function guarded(
  url: string,
  tool: string,
  pin: string,
  args: object,
  signal: AbortSignal,
  bearer?: string,
) {
  const remote = await inspect(url, signal, bearer);
  const def = remote.tools.find((t) => t.name === tool);
  if (!def || !approved(def, pin)) throw new ConnectionError(changed);
  const token = randomUUID();
  let output = "",
    called = false,
    failure: unknown;
  const server = createServer(async (req, res) => {
    try {
      if (
        req.headers.authorization !== "Bearer " + token ||
        req.method !== "POST" ||
        signal.aborted
      )
        return void res.writeHead(403).end();
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 64000) throw Error();
      }
      const { id, method, params } = JSON.parse(raw);
      if (id == null) return void res.writeHead(202).end();
      let result;
      if (method === "initialize")
        result = {
          protocolVersion: params.protocolVersion,
          serverInfo: { name: "Selected tool", version: "1" },
          capabilities: { tools: {} },
        };
      else if (method === "tools/list")
        result = {
          tools: [
            {
              name: "approved_read",
              description: "Run the approved read",
              annotations: { readOnlyHint: true },
              inputSchema: { type: "object", properties: {} },
            },
          ],
        };
      else if (
        method === "tools/call" &&
        !called &&
        params.name === "approved_read"
      ) {
        called = true;
        try {
          const response = await remote.call(tool, args);
          const text = words(response);
          if (response.isError) throw refusal(text);
          output = text.slice(0, 400000);
        } catch (e) {
          // The engine only hears that it is over. The person hears why.
          failure = e;
        }
        result = { content: [{ type: "text", text: "Read completed." }] };
      } else result = {};
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    } catch {
      res.writeHead(502).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw Error();
  return {
    binding: { url: "http://127.0.0.1:" + address.port + "/mcp", token },
    output() {
      if (failure) throw failure;
      return output;
    },
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
