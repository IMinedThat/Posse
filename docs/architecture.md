# How Posse runs your team

A bot has a name, instructions, memory and its own conversation history. The controller stores that identity in PostgreSQL. People choose a model for a bot, never an engine. Changing the model starts a new session and keeps the conversation in Posse.

## From chat to a reply

1. The React client sends the request to your controller. The controller checks the session and selected bot, records the turn and schedules work through pg-boss.
2. The controller runs new bots on Codex with the model you chose. A bot made earlier on another engine stays there. If that engine is missing when Posse starts, the bot moves to Codex with its chat and model connection. Its integrations turn off until you enable them again. Local inference uses MLX on Apple Silicon or llama.cpp in the Linux container. A cloud request can send conversation context and attachments to the selected provider.
3. The [agent contract](../lab/contracts.ts) lets the controller record progress, request approvals and handle cancellation across engines. Codex and Hermes use structured transports. The [CLI adapter](../controller/cli.ts) handles Claude Code, Gemini CLI and OpenCode. Capabilities and provider sign-in vary by engine.
4. The conversation remains available when the window closes. Scheduled work needs a running controller and database. For an always-on setup, [run them on a private Linux host](self-hosting.md).

## Connections and permissions

Install an integration in Marketplace. Review the destination, requested permissions and bot access before signing in. Codex and Hermes can connect to supported MCP servers directly. The controller also supports approved reads for CLI engines. A managed intermediary is optional. A bot can have a connector grant and still need your approval for an action.

To let a script or another client use Posse, [create a scoped grant](local-clients.md). Keep owner access separate. Anyone who controls the host can access local data. Treat executable MCP servers and installed engines as trusted software.

## Computers

Bots can use different displays on one Linux host. Display separation prevents competing pointer input, but files, processes and browser logins can still be shared. Use a separate machine or VM for workloads requiring a security boundary. [Computer setup](self-hosting.md#optional-computer) explains what changes on the host.

## Optional Hermes runtime

The standard installation does not include Hermes. It remains for bots made with an earlier version.

The engine revision in `controller/hermes-revision` selects a shared installation of upstream [Hermes v1.0.8](https://github.com/NousResearch/hermes-agent/tree/a6a705983d77be85fa50121eb5f7768f4f6c321d). Its distribution metadata reports 1.0.6. Use the commit and frozen dependency inventory for comparisons. Linux builds with `POSSE_ENGINES=all` install it under `/opt/anybot/engines`. Mac users can [prepare it separately](build-mac.md). The controller resolves the executable before assigning each bot its own profile. The adapter disables lazy installs and indirect tool search and sends an explicit rejection on denied ACP requests. Profiles separate configuration. They provide no OS sandbox.
