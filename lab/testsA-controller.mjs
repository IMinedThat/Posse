import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";

async function free() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}

export async function controllerFixture() {
  const run = randomUUID(),
    path = `.lab/test-${run}/`;
  const web = await free(),
    data = await free(),
    origin = "http://127.0.0.1:" + web;
  let server;
  async function start(more = {}) {
    server = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        "--import",
        "./lab/perf-ports.mjs",
        "controller/main.ts",
      ],
      {
        env: {
          ...process.env,
          PERSONAL_AI_DATA: ".lab",
          TEST_WORKSPACE: "1",
          TEST_FIRST_RUN: "1",
          TEST_NO_LOCAL: "1",
          TEST_RUN: run,
          NATIVE_SMOKE: "0",
          PERF_WEB: String(web),
          PERF_DATA: String(data),
          ...more,
        },
        stdio: ["ignore", "pipe", "inherit", "ipc"],
      },
    );
    await new Promise((ok, fail) => {
      server.stdout.on("data", (d) => String(d).includes("Ready.") && ok());
      server.once("exit", () => fail(Error("The controller stopped")));
    });
  }
  async function stop() {
    if (!server || server.exitCode !== null || server.signalCode) return;
    const exit = once(server, "exit");
    server.kill();
    await exit;
  }
  return { path, web, origin, start, stop };
}
