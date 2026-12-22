// Fixed local test executable. No shell, network or filesystem access.
import { createInterface } from "node:readline";
for await (const line of createInterface({ input: process.stdin })) {
  const { method, id, params } = JSON.parse(line);
  if (id == null) continue;
  const result =
    method === "initialize"
      ? {
          protocolVersion: params.protocolVersion,
          serverInfo: { name: "notes", version: "1" },
          capabilities: { tools: {} },
        }
      : method === "tools/list"
        ? {
            tools: [
              {
                name: "read_note",
                description: "Read the offline note",
                inputSchema: { type: "object", properties: {} },
                annotations: { readOnlyHint: true },
              },
            ],
          }
        : method === "tools/call"
          ? { content: [{ type: "text", text: "Offline ferry receipt" }] }
          : {};
  console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
}
