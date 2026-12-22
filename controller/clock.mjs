import { createInterface } from "node:readline";
for await (const line of createInterface({ input: process.stdin })) {
  const { method, id, params } = JSON.parse(line);
  if (id == null) continue;
  let result;
  if (method === "initialize")
    result = {
      protocolVersion: params.protocolVersion,
      serverInfo: { name: "Workspace clock", version: "1" },
      capabilities: { tools: {} },
    };
  else if (method === "tools/list")
    result = {
      tools: [
        {
          name: "current_time",
          description: "Read date, time and time zone on this computer",
          inputSchema: {
            type: "object",
            properties: {},
            additionalProperties: false,
          },
          annotations: { readOnlyHint: true },
        },
      ],
    };
  else if (method === "tools/call" && params.name === "current_time")
    result = {
      content: [
        {
          type: "text",
          text:
            new Date().toISOString() +
            " · " +
            Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      ],
    };
  else result = {};
  console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
}
