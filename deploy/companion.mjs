import { createServer } from "node:https";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import ipaddr from "ipaddr.js";

// A private VPN terminates at the host. Never forward cookies, client-supplied
// destinations, owner routes or controller response headers.
export function privateAddress(host) {
  return (
    ipaddr.isValid(host) &&
    ["loopback", "private", "carrierGradeNat", "uniqueLocal"].includes(
      ipaddr.parse(host).range(),
    )
  );
}
export function gateway(tls, port = 4319) {
  if (![4317, 4318, 4319].includes(port))
    throw Error("Unknown controller port");
  const server = createServer(
    {
      ...tls,
      minVersion: "TLSv1.2",
      requestTimeout: 15000,
      headersTimeout: 10000,
    },
    async (req, res) => {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Type", "application/json");
      const fail = (code) => {
        res.writeHead(code);
        res.end("{}");
      };
      if (
        req.method !== "POST" ||
        req.headers.origin ||
        !/^\/(pair|companion\?conversation=(main|scout|[a-f0-9-]{36}))$/.test(
          req.url,
        )
      )
        return fail(404);
      if (!/^Bearer [\w-]{32}$/.test(req.headers.authorization || ""))
        return fail(401);
      try {
        let raw = "";
        req.setEncoding("utf8");
        for await (const part of req) {
          raw += part;
          if (raw.length > 16000) return fail(413);
        }
        const upstream = await fetch("http://127.0.0.1:" + port + req.url, {
          method: "POST",
          headers: { authorization: req.headers.authorization },
          redirect: "error",
          body: raw,
          signal: AbortSignal.timeout(12000),
        });
        const body = await upstream.text();
        res.writeHead(upstream.status);
        res.end(body);
      } catch {
        fail(502);
      }
    },
  );
  server.maxConnections = 32;
  return server;
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {
    PAI_BIND: bind,
    PAI_CERT: cert,
    PAI_KEY: key,
    PAI_LOCAL_PORT: port = "4319",
  } = process.env;
  if (
    !bind ||
    !privateAddress(bind) ||
    !cert ||
    !key ||
    !["4317", "4319"].includes(port)
  )
    throw Error(
      "Supply a private interface address, certificate, key and local port 4317 or 4319.",
    );
  gateway(
    { cert: readFileSync(cert), key: readFileSync(key) },
    Number(port),
  ).listen(8443, bind);
}
