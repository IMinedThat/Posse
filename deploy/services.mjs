// Private service pilot. No public listener or commercial enrollment.
// Point the upstream at a loopback-only self-hosted controller or its SSH tunnel.
import { createServer } from "node:http";
import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
const plans = ["companion", "mail"];
export function change(dir, service, seconds) {
  if (
    !plans.includes(service) ||
    !Number.isSafeInteger(seconds) ||
    seconds < 0 ||
    seconds > 86400
  )
    throw Error("Choose companion or mail and 0–86400 seconds");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = resolve(dir, service);
  const tmp = path + "." + process.pid;
  writeFileSync(tmp, String(Date.now() + seconds * 1000), {
    mode: 0o600,
    flag: "wx",
  });
  renameSync(tmp, path);
}
export function relay(dir, upstream = 4319, port = 4320) {
  const enabled = (service) => {
    try {
      return Number(readFileSync(resolve(dir, service), "utf8")) > Date.now();
    } catch {
      return false;
    }
  };
  const host = "127.0.0.1:" + port;
  const app = createServer(async (req, res) => {
    const end = (status) => res.writeHead(status).end();
    res.setHeader("cache-control", "no-store");
    res.setHeader(
      "content-security-policy",
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
    );
    try {
      if (
        req.headers.host !== host ||
        (req.headers.origin && req.headers.origin !== "http://" + host)
      )
        return end(403);
      const url = req.url;
      const mail =
        /^\/receive\?conversation=(main|scout|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})&kind=mail$/.test(
          url,
        );
      const allowed =
        req.method === "GET"
          ? url === "/" || /^\/assets\/[\w-]+\.(js|css)$/.test(url)
          : req.method === "POST" &&
            (mail ||
              url === "/pair" ||
              /^\/companion\?conversation=(main|scout|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.test(
                url,
              ));
      if (!allowed) return end(403);
      const plan = mail ? "mail" : "companion";
      if (!enabled(plan)) return end(403);
      const headers = {};
      if (mail) {
        headers["x-time"] = req.headers["x-time"] || "";
        headers["x-signature"] = req.headers["x-signature"] || "";
      } else if (req.method === "POST") {
        if (!/^Bearer [\w-]{32}$/.test(req.headers.authorization || ""))
          return end(401);
        headers.authorization = req.headers.authorization;
      }
      let raw = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 16000) return end(413);
      }
      if (!enabled(plan)) return end(403);
      const r = await fetch("http://127.0.0.1:" + upstream + url, {
        method: req.method,
        headers,
        body: req.method === "POST" ? raw : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      const bytes = Buffer.from(await r.arrayBuffer());
      if (!enabled(plan)) return end(403);
      res
        .writeHead(r.status, {
          "content-type": r.headers.get("content-type") || "application/json",
        })
        .end(bytes);
    } catch {
      end(503);
    }
  });
  return app.listen(port, "127.0.0.1");
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = resolve(".lab/pilot-leases");
  const [action, service, seconds] = process.argv.slice(2);
  if (action === "serve") relay(dir);
  else if (action === "subscribe" || action === "revoke")
    change(dir, service, action === "subscribe" ? Number(seconds) : 0);
  else
    throw Error("Use serve, subscribe <service> <seconds> or revoke <service>");
}
