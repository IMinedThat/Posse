import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { once } from "node:events";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
export async function grafana() {
  const home = resolve(".lab/providers/grafana");
  const dir = mkdtempSync(resolve(".lab/grafana-test-"));
  const port = await new Promise((ok) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => ok(p));
    });
  });
  const url = "http://127.0.0.1:" + port;
  const password = randomUUID();
  const child = spawn(home + "/bin/grafana", ["server", "--homepath", home], {
    cwd: dir,
    stdio: "ignore",
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      GF_SERVER_HTTP_ADDR: "127.0.0.1",
      GF_SERVER_HTTP_PORT: String(port),
      GF_SECURITY_ADMIN_PASSWORD: password,
      GF_PATHS_DATA: dir + "/data",
      GF_PATHS_LOGS: dir + "/logs",
      GF_PATHS_PLUGINS: dir + "/plugins",
      GF_ANALYTICS_REPORTING_ENABLED: "false",
      GF_ANALYTICS_CHECK_FOR_UPDATES: "false",
      GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES: "false",
      GF_PLUGINS_PREINSTALL_DISABLED: "true",
      GF_NEWS_NEWS_FEED_ENABLED: "false",
      GF_AUTH_ANONYMOUS_ENABLED: "false",
    },
  });
  const exited = once(child, "exit");
  const close = async () => {
    if (child.exitCode === null) child.kill();
    await exited;
    rmSync(dir, { recursive: true, force: true });
  };
  const api = async (path, body, method = body ? "POST" : "GET") => {
    const r = await fetch(url + "/api/" + path, {
      method,
      headers: {
        "content-type": "application/json",
        authorization:
          "Basic " + Buffer.from("admin:" + password).toString("base64"),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) throw Error(path + " " + r.status);
    return r.json();
  };
  try {
    for (let i = 0; i < 200; i++) {
      if (child.exitCode !== null) throw Error("Grafana exited");
      if (
        await fetch(url + "/api/health").then(
          (r) => r.ok,
          () => false,
        )
      )
        break;
      await delay(200);
    }
    await api("dashboards/db", {
      dashboard: {
        title: "Local ferry readings",
        schemaVersion: 39,
        panels: [],
        tags: [],
      },
    });
    const account = await api("serviceaccounts", {
      name: "Bot reader",
      role: "Viewer",
    });
    const tokens = "serviceaccounts/" + account.id + "/tokens";
    return {
      url,
      close,
      issue: async (secondsToLive = 3600) => {
        const { id, key } = await api(tokens, {
          name: randomUUID(),
          secondsToLive,
        });
        return {
          key,
          revoke: () => api(tokens + "/" + id, undefined, "DELETE"),
        };
      },
    };
  } catch (e) {
    await close();
    throw e;
  }
}
