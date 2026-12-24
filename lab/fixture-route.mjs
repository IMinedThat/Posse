// Preloaded only by lab/live on a disposable controller. Keep TLS hostname
// verification and the normal redirect and address policy in the request path.
import dns from "node:dns/promises";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { readFileSync } from "node:fs";
if (process.env.TEST_WORKSPACE !== "1" || !process.env.TEST_RUN)
  throw Error("Test workspace required");
const hosts = [
  "fixture.example.test",
  "backend.composio.dev",
  "mcp.composio.dev",
  "mcp.notion.com",
  "mcp.kiwi.com",
];
const resolve = dns.resolve4,
  request = https.request;
dns.resolve4 = (host, ...args) =>
  hosts.includes(host)
    ? Promise.resolve(["93.184.216.34"])
    : resolve(host, ...args);
https.request = (options, ...rest) =>
  request(
    hosts.includes(options.servername)
      ? {
          ...options,
          hostname: "127.0.0.1",
          port: Number(process.env.MCP_TEST_PORT),
          ca: readFileSync(process.env.MCP_TEST_CA),
        }
      : options,
    ...rest,
  );
syncBuiltinESMExports();
