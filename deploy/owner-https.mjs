// Optional, single-owner Linux access on a private VPN. The controller still
// authenticates every operation. This listener holds no workspace secrets.
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:https";
import { pathToFileURL } from "node:url";
import { privateAddress } from "./companion.mjs";

export function ownerGateway(tls, hostname, port = 4319) {
  if (
    !/^[a-z0-9.-]+$/.test(hostname) ||
    new URL("https://" + hostname).hostname !== hostname
  )
    throw Error("Supply a lowercase VPN hostname.");
  const server = createServer(
    { ...tls, minVersion: "TLSv1.2", headersTimeout: 10000 },
    (req, res) => {
      const authority = hostname + ":" + req.socket.localPort;
      const origin = "https://" + authority;
      const fail = (status) => {
        if (res.headersSent) return res.destroy();
        res.writeHead(status, {
          "cache-control": "no-store",
          "content-type": "text/plain; charset=utf-8",
        });
        res.end(
          status === 503
            ? "Posse is unavailable. Check ./posse doctor on the server, then reload."
            : "Request refused.",
        );
      };
      if (
        req.headers.host !== authority ||
        !["GET", "POST"].includes(req.method) ||
        ((req.method === "POST" || req.headers.origin !== undefined) &&
          req.headers.origin !== origin) ||
        !/^\/(?!\/)/.test(req.url)
      )
        return fail(403);
      // Keep callbacks, device pairing and machine APIs off this listener.
      const path = req.url.split("?")[0];
      const asset =
        req.method === "GET" &&
        (path === "/" ||
          /^\/assets\/[\w-]+\.(js|css|png)$/.test(path) ||
          ["/notifications.js", "/third-party/web-licenses.md"].includes(path));
      const auth = req.headers.authorization || "";
      const login = req.method === "POST" && path === "/owner-login";
      if (
        !asset &&
        (!/^\/[a-z-]+$/.test(path) ||
          ["/desktop", "/receive", "/pair", "/companion", "/mcp"].includes(
            path,
          ) ||
          !(login ? /^Bearer owner-[\w-]{32}$/ : /^Bearer [a-f0-9]{64}$/).test(
            auth,
          ))
      )
        return fail(401);
      const headers = { origin: "http://127.0.0.1:" + port };
      if (!asset) headers.authorization = auth;
      for (const key of ["content-type", "x-posse-protocol"])
        if (req.headers[key]) headers[key] = req.headers[key];
      const upstream = request(
        {
          hostname: "127.0.0.1",
          port,
          method: req.method,
          path: req.url,
          headers,
        },
        (reply) => {
          if (reply.statusCode >= 300 && reply.statusCode < 400) {
            reply.destroy();
            return fail(503);
          }
          res.writeHead(reply.statusCode, reply.headers);
          reply.on("error", () => res.destroy());
          reply.pipe(res);
        },
      );
      upstream.on("error", () => fail(503));
      res.on("close", () => upstream.destroy());
      req.pipe(upstream);
    },
  );
  server.maxConnections = 64;
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {
    PAI_BIND: bind,
    PAI_HOST: host,
    PAI_CERT: cert,
    PAI_KEY: key,
  } = process.env;
  if (!bind || !privateAddress(bind) || !host || !cert || !key)
    throw Error("Supply a private VPN address, hostname, certificate and key.");
  ownerGateway(
    { cert: readFileSync(cert), key: readFileSync(key) },
    host,
  ).listen(8443, bind);
}
