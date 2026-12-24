# Posse source beta

Run one personal AI team on a trusted computer. On a Mac, [download the app](../README.md#download) and connect ChatGPT or Claude. A [Linux installation](self-hosting.md) includes the web client, controller, database and a small local model, so it needs no account. There is no hosted account or commercial hosting service in this preview.

## First checks

1. Ask a bot a question, reopen the chat and confirm the answer remains.
2. Create another bot and ask the first to delegate a small task. Check the recipient, shared context and result.
3. Before connecting a real account, review bot access and try rejecting a tool request. A connected service can charge you or change external data.
4. On Linux, [back up the workspace](self-hosting.md) and test recovery into a separate project before relying on it. Keep the encryption key separately. Expect to reconnect devices and accounts.

## What was exercised

| Environment | Coverage |
| --- | --- |
| Apple Silicon, macOS 27.0.1 | Local development bundle, web client and adapter trials. |
| Beta 2 download, macOS 27.0.1 | On 23 December 2026 the app was built from the public source. Its browser download with Open Anyway, its Terminal install, a first start with an empty workspace and the native window check passed. ChatGPT was checked against a stand-in. Linux and the phone apps were not checked again for this version. |
| Beta 4 download, macOS 27.0.1 | On 24 December 2026 the app was built from the public source. Its Terminal install, a hidden start, the self-update rehearsal and an update over the published beta 3 with sample chats passed. Models, apps and notifications were checked against stand-ins, not real accounts. The browser download, Linux and the phone apps were not checked again for this version. |
| Debian 13 ARM64 virtual machine | On 22 December 2026, a clean server installed from the source archive with one command, using Debian's Docker 26.1.5. Chat, PDF and image text, the optional computer, an update from an earlier build, a reboot, and an encrypted backup restored into a second workspace all passed. The version without Hermes then installed fresh, and updated a workspace that used it. The Hermes bot kept its chat and answered on Codex, its integration turned off, and the controller image went from 2.66 to 1.96 GB. The optional image with every engine also built and matched its locks. After the rename to Posse, a workspace from the previous name updated with its chat, integrations and screens, and a fresh install with screens returned a live picture. |
| Linux amd64 under Apple Rosetta | Container build, local inference, group and delegated work, backup and recovery. Physical x86-64 remains unverified. |
| Codex and four optional engines | Hermes, Claude Code, Gemini CLI and OpenCode beside the default Codex, with local provider fixtures. These tests exercise request formats and session behavior without real cloud credentials. |
| Mobile | Expo exports for Android and iOS. Native installation and real push delivery remain unverified. |

See the [earlier candidate logs](beta-1.md) for historical results. Dependency versions and packaging changed across those builds. Use the [current release checks](release-operations.md) for a new build.

## Limits

Read the [security and licensing review](security-licensing-review.md) before installation. The optional Hermes engine includes a Pillow version with an open availability advisory. The standard installation does not include it.

- Use one trusted owner per host. Bots can share files, logins and processes. Separate displays and permissions do not isolate untrusted code.
- Use a private tunnel for remote access. The controller must remain awake for scheduled work. Short restart tests do not establish overnight reliability, sleep recovery or connectivity from a separate network.
- The Mac app has no Developer ID signature or notarization. You allow it once in System Settings. Since beta 3 it updates itself with versions signed by this project’s own key. The minimum target is macOS 15. Testing on that OS is still pending.
- Automated checks never sign in to a real account. ChatGPT and Claude were tried by hand. Provider billing and most Marketplace services still need trying with real accounts.
- Software inventories and automated scans cannot substitute for independent security and redistribution review. Follow the [security policy](../SECURITY.md) for sensitive reports.
