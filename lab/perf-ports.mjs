// Loaded before a throwaway controller by perf-mac.mjs, never by Posse itself.
// Test workspaces have fixed ports that only one check can use at a time. This
// moves one to two free ports, so it can run beside another check. It also
// counts what the controller asks the database.
import http from "node:http";
import net from "node:net";
import { writeFileSync } from "node:fs";
import pg from "pg";

const [web, data] = [process.env.PERF_WEB, process.env.PERF_DATA].map(Number);
if (process.env.TEST_WORKSPACE !== "1" || !(web > 1024) || !(data > 1024))
  throw Error("perf-ports.mjs only works for perf-mac.mjs");
const usual = 4318;
// Posse, other checks and their databases. Nothing here may reach them.
const taken = new Set([4317, 4318, 4319, 4328, 55442, 55443, 55444, 55448]);

const { connection, root } = await import("../controller/workspace.ts");
connection.port = data;

const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (port, ...rest) {
  if (port === usual) port = web;
  if (taken.has(Number(port?.port ?? port)))
    throw Error("Port in use: " + port);
  return listen.call(this, port, ...rest);
};
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...to) {
  const first = Array.isArray(to[0]) ? to[0][0] : to[0];
  if (taken.has(Number(first?.port ?? first)))
    throw Error("Not reached during a measurement: " + (first?.port ?? first));
  return connect.apply(this, to);
};
// The controller only answers under its usual address.
const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (name, req, ...rest) {
  if (name === "request") {
    const swap = (s) => s?.replace("127.0.0.1:" + web, "127.0.0.1:" + usual);
    req.headers.host = swap(req.headers.host);
    if (req.headers.origin) req.headers.origin = swap(req.headers.origin);
  }
  return emit.call(this, name, req, ...rest);
};
// Tries out a slower timer without changing Posse: "700=5000,2000=5000".
const slower = new Map(
  (process.env.PERF_SLOWER ?? "")
    .split(",")
    .filter(Boolean)
    .map((x) => x.split("=").map(Number)),
);
const every = globalThis.setInterval;
globalThis.setInterval = (go, ms, ...rest) =>
  every(go, slower.get(ms) ?? ms, ...rest);
// How often each question went to the database. Written down only when asked.
const asked = {};
const query = pg.Client.prototype.query;
pg.Client.prototype.query = function (what, ...rest) {
  const text = String(what?.text ?? what)
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 110);
  asked[text] = (asked[text] ?? 0) + 1;
  return query.call(this, what, ...rest);
};
process.on("SIGUSR2", () =>
  writeFileSync(`${root}/asked-${process.pid}.json`, JSON.stringify(asked)),
);
