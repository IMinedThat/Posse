// Normalized, non-secret observations from native runs. Never store raw RPC
// recordings here; those can include home paths, session IDs or credentials.
export const v1 = {
  codex: {
    version: "0.179.0",
    transport: "app-server",
    tool: "read_note",
    approval: "item/commandExecution/requestApproval",
    completed: "completed",
    cancelled: "interrupted",
  },
  hermes: {
    version: "1.0.8",
    transport: "ACP",
    tool: "mcp__notes__read_note",
    approval: "session/request_permission",
    completed: "end_turn",
    cancelled: "cancelled",
  },
} as const;
