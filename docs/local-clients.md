# Connecting a local app

Open Bot settings → More settings → Local apps & scripts on the controller you intend to use. Check the host, give the client a name and choose the smallest set of permissions it needs. Copy the key once to the client’s secret store. Use a separate key for each client. Access expires after one hour by default, with one day and one week available. Revoke a key here or deactivate its bot to remove access. Changing the engine generation invalidates grants. Restarting alone does not revoke them.

The two addresses shown in settings are on that same controller. Keep them on loopback or inside your private tunnel. Anyone with a key and network access to this host can exercise its permissions. Do not put keys in URLs, committed settings, screenshots, logs or chat. No account or third-party gateway is required.

## Scripts

POST JSON to `/api/v1` with `Authorization: Bearer <key>` and `Content-Type: application/json`. Each body consists of an `op` string and an optional `args` object. The server binds the bot. Clients cannot select another conversation.

| Permission | Operations | Effect |
| --- | --- | --- |
| status | status | Returns a busy flag. This is the default permission. |
| routines | routines | Lists IDs, next times, zones and recurrence flags. Excludes names and instructions. |
| message | message, result | Submit a local turn with a fresh UUID in `id` and a string in `text`. Retrieve that key’s own result with `id`. No prior chat history, memory, slash commands, delegation or external model access. The turn is visible in the bot’s conversation. |
| notes | pending_notes, decide_note | Read pending note text and IDs, then pass an `id` and boolean `approve` to decide. This permission authorizes saving or discarding local notes. File writes and tool approvals are excluded. |

Retry a message with the same UUID and identical text. A conflict can mean that the ID was reused with different text or that the bot is busy. Check the result before attempting another submission. Revoking a grant prevents further reads and submissions. It does not undo a saved note or cancel an already accepted message.

## MCP

Use the displayed `/mcp` endpoint with the same authorization header and a client supporting stateless HTTP POST with JSON responses. Initialize, send the initialized notification and list tools. Only granted operations appear. Tool names and argument fields match the table. The service has no GET event stream, public discovery, OAuth enrollment or remote hosting requirement. Run `node lab/live.mjs --clients` against a disposable controller to verify the boundary.
