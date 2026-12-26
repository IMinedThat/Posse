// Lets a check run on free ports of its own, so several can run side by side and
// none meets an open Posse. Preload it with --import. It only moves the ports of a
// disposable test workspace, and only on this computer.
import child from "node:child_process";
import net from "node:net";
import { once } from "node:events";
import { syncBuiltinESMExports } from "node:module";
if (process.env.TEST_WORKSPACE && process.env.TEST_WORKSPACE !== "1")
  throw Error("Test workspace required");
const web = 4318,
  database = 55443;
if (!process.env.TEST_OWN_PORTS) {
  const free = async () => {
    const server = net.createServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    return server;
  };
  // Both are open at once, so they can't be the same one.
  const taken = [await free(), await free()];
  process.env.TEST_OWN_PORTS = taken.map((s) => s.address().port).join();
  await Promise.all(taken.map((s) => new Promise((ok) => s.close(ok))));
}
const [here, data] = process.env.TEST_OWN_PORTS.split(",").map(Number);
const moved = new Map([
  [web, here],
  [database, data],
]);
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (port, ...rest) {
  return listen.call(this, moved.get(port) ?? port, ...rest);
};
// The page and the workspace still go by the usual address, which Posse checks.
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const move = (at) =>
    at && typeof at === "object" && !Array.isArray(at)
      ? moved.has(Number(at.port))
        ? { ...at, port: moved.get(Number(at.port)) }
        : at
      : (moved.get(Number(at)) ?? at);
  // Node hands its own calls over as one list.
  if (Array.isArray(args[0])) args[0][0] = move(args[0][0]);
  else args[0] = move(args[0]);
  return connect.apply(this, args);
};
// PostgreSQL is a program of its own, so it has to be told.
const spawn = child.spawn;
child.spawn = function (program, args, ...rest) {
  return spawn.call(
    this,
    program,
    /postgres$/.test(String(program)) && Array.isArray(args)
      ? args.map((a) => (a === String(database) ? String(data) : a))
      : args,
    ...rest,
  );
};
syncBuiltinESMExports();
// Whatever this starts moves along. Without it, it would take the usual ports.
const itself = "--import=" + import.meta.url;
if (!process.env.NODE_OPTIONS?.includes(itself))
  process.env.NODE_OPTIONS = [process.env.NODE_OPTIONS, itself]
    .filter(Boolean)
    .join(" ");
if (/live\.mjs$/.test(process.argv[1] ?? "")) {
  const { chromium } = await import("playwright");
  const launch = chromium.launch.bind(chromium);
  chromium.launch = (options = {}) =>
    launch({
      ...options,
      headless: true,
      args: [
        ...(options.args ?? []),
        `--host-resolver-rules=MAP 127.0.0.1:${web} 127.0.0.1:${here}`,
      ],
    });
}
