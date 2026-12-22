import { resolve } from "node:path";
import type { Engine } from "./adapter.ts";
export type Binding =
  | { grafana: string; token: string; binary: string }
  | { clock: true }
  | { url: string; token: string }
  | { local: true }
  | { learn: true }
  | { official: true };
export function localUrl(raw: string) {
  const url = new URL(raw);
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.href !== raw
  )
    throw Error("Lab permits canonical loopback HTTP only");
  return raw;
}
export function config(engine: Engine, base: string, binding?: Binding) {
  localUrl(base);
  const notes = !binding
    ? undefined
    : "grafana" in binding
      ? {
          command: binding.binary,
          args: [
            "-t",
            "stdio",
            "--enabled-tools",
            "search",
            "--disable-write",
            "--usage-stats=disabled",
          ],
        }
      : "clock" in binding
        ? { command: process.execPath, args: [resolve("controller/clock.mjs")] }
        : "local" in binding
          ? { command: process.execPath, args: [resolve("lab/notes.mjs")] }
          : "learn" in binding
            ? { url: "https://learn.microsoft.com/api/mcp" }
            : "official" in binding
              ? { url: "https://developers.openai.com/mcp" }
              : { url: localUrl(binding.url) };
  const grafana = binding && "grafana" in binding;
  const useToken = binding && "url" in binding;
  if (engine === "codex") {
    const fields = Object.entries(notes ?? {}).map(
      ([k, v]) => k + " = " + JSON.stringify(v),
    );
    if (binding && ("official" in binding || "learn" in binding))
      fields.push("startup_timeout_sec = 35", "required = true");
    if (grafana)
      fields.push('env_vars = ["GRAFANA_URL","GRAFANA_SERVICE_ACCOUNT_TOKEN"]');
    if (useToken) fields.push('bearer_token_env_var = "LAB_TOKEN"');
    return (
      `model = "local-test"
model_provider = "lab"
approval_policy = "on-request"
sandbox_mode = "read-only"
[model_providers.lab]
name = "lab"
base_url = "${base}"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
` + (notes ? "[mcp_servers.notes]\n" + fields.join("\n") + "\n" : "")
    );
  }
  return JSON.stringify({
    model: {
      default: "local-test",
      provider: "custom",
      base_url: base,
      api_key: "dummy",
    },
    // Each Posse profile owns its ACP service. Retire it when the viewer leaves.
    security: { allow_lazy_installs: false },
    _config_version: 60,
    gateway: { unmanaged_idle_exit_seconds: 1 },
    auxiliary: { title_generation: { enabled: false } },
    // The adapter and explicit MCP approvals use the server's actual tool names.
    tools: { tool_search: { enabled: "off" } },
    platform_toolsets: { acp: ["file", ...(notes ? ["notes"] : [])] },
    mcp_servers: notes
      ? {
          notes: {
            ...notes,
            env: grafana
              ? {
                  GRAFANA_URL: "${GRAFANA_URL}",
                  GRAFANA_SERVICE_ACCOUNT_TOKEN:
                    "${GRAFANA_SERVICE_ACCOUNT_TOKEN}",
                }
              : undefined,
            headers: useToken
              ? { Authorization: "Bearer ${LAB_TOKEN}" }
              : undefined,
          },
        }
      : {},
  });
}
