import { resolve4 } from "node:dns/promises";
import { request } from "node:https";
import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import ip from "ipaddr.js";
import { ConnectionError, digest } from "./native.ts";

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
};
export async function inspect(
  raw: string,
  signal: AbortSignal,
  bearer?: string,
) {
  if (
    bearer !== undefined &&
    (typeof bearer !== "string" ||
      !/^[-A-Za-z0-9._~+/=]{10,2048}$/.test(bearer))
  )
    throw new ConnectionError("Enter a valid server credential.");
  const url = endpoint(raw);
  const addresses = await resolve4(url.hostname);
  if (!addresses.length || !addresses.every(publicAddress))
    throw new ConnectionError(
      "Private and reserved networks are blocked. Choose a public HTTPS endpoint.",
    );
  const address = addresses[0];
  let session = "",
    version = "2025-03-26",
    seq = 0;
  async function rpc(method: string, params: object, notification = false) {
    const id = notification ? undefined : ++seq;
    const response = await new Promise<import("node:http").IncomingMessage>(
      (ok, fail) => {
        const req = request(
          {
            hostname: address,
            servername: url.hostname,
            port: 443,
            method: "POST",
            path: url.pathname,
            agent: false,
            signal: AbortSignal.any([signal, AbortSignal.timeout(14000)]),
            headers: {
              Host: url.hostname,
              ...(bearer
                ? url.hostname === "mcp.composio.dev"
                  ? { "x-api-key": bearer }
                  : { Authorization: "Bearer " + bearer }
                : {}),
              accept: "application/json, text/event-stream",
              "content-type": "application/json",
              "mcp-protocol-version": version,
              ...(session ? { "mcp-session-id": session } : {}),
            },
          },
          ok,
        );
        req.on("error", fail);
        req.end(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
      },
    );
    const status = response.statusCode!;
    if (status < 200 || status >= 300) {
      response.destroy();
      throw new ConnectionError(
        status === 401 || status === 403
          ? "Check the credential and read permissions for this server."
          : status >= 300 && status < 400
            ? "Redirect blocked. Enter the final HTTPS URL."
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
          const line = event.split(/\r?\n/).find((s) => s.startsWith("data:"));
          if (!line) continue;
          const data = JSON.parse(line.slice(5));
          if (data.id === id && data.result) return clean(data.result);
        }
      }
    }
    const parsed = JSON.parse(text);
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
      fingerprint: digest(JSON.stringify(t)),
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
  if (!def || def.fingerprint !== pin)
    throw new ConnectionError(
      "The tool definition changed. Remove it and review the new tool list.",
    );
  const token = randomUUID();
  let output = "",
    called = false;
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
        const response = await remote.call(tool, args);
        if (response.isError) throw Error();
        output = response.content
          .filter((c: any) => c.type === "text")
          .map((c: any) => c.text)
          .join("\n")
          .slice(0, 8000);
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
    output: () => output,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}
