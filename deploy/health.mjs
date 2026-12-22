// Probe the authenticated workspace and its database without printing either.
import { readFileSync } from "node:fs";
try {
  const response = await fetch("http://127.0.0.1:4319/bots", {
    method: "POST",
    headers: {
      authorization: "Bearer " + readFileSync(".lab/server/owner", "utf8"),
    },
    body: JSON.stringify({ op: "list" }),
    signal: AbortSignal.timeout(3500),
    redirect: "error",
  });
  const result = await response.json();
  if (
    !response.ok ||
    !Array.isArray(result.bots) ||
    !result.engines.some((e) => e.installed)
  )
    process.exitCode = 1;
} catch {
  process.exitCode = 1;
}
