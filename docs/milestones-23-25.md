# Posse personal release candidate

This private candidate covers Milestones 23–25 at schema 040. The Mac app remains a local development build. No sign-in, login item, VPN, push project or remote machine is enabled on the owner's behalf.

## 23 · Daily use

Open the managed app after quitting older tray copies. On the first eligible upgrade it saves a cold database rollback point. Follow the [restore guide](self-hosting.md#desktop-upgrade-and-rollback) before changing an existing installation.

- Start typing with the default local engine. **Bot settings → Model** keeps engine and provider choices out of the composer. For Codex, the Connection dialog refreshes during ChatGPT sign-in. Provider keys still require unlock. Each cloud send needs confirmation.
- **Automatic** picks an installed local model by request complexity and availability. **Automatic · Economy** skips the classifier on ambiguous requests and prefers the smaller model. Both use a larger installed model for clearly demanding requests. Inspect the selection in answer details.
- **Settings → Chats → Answer simple cloud questions locally** is off by default. This device can route short standalone questions and greetings to the first installed local model. These runs get a fresh session without conversation context and stay out of subsequent provider history. A selected file, missing local model or unrecognized request keeps the usual approval flow. There is no silent escalation to paid inference or comparison of arbitrary provider prices.
- **Settings → General → Startup** is available in the packaged app. Enabling it writes a user login item for that exact app path. Turn it off before moving the app. A controller failure allows two automatic restarts in a minute. Interrupted work stays interrupted. Closing the workspace, logging out and sleeping the Mac stop local execution. Use the Linux controller for always-on scheduling.
- Ask a bot by name to delegate a task. Review the participants in Activity. Pausing, cancellation, stale controls and retry budgets still apply. A restored workspace keeps automatic routing disabled.

## 24 · Learning from use

Memory suggests preference statements from the most recent 200 eligible messages over 90 days. The count reflects repeated text after case and outer-space normalization. Review the wording, choose recipients if needed and explicitly save. Dismissal suppresses existing matching messages. Forgetting or correcting a fact suppresses its earlier source text without rewriting chat history. A fresh request may create another suggestion. Saved facts can be edited, archived, expired or forgotten.

A repeated request such as “Prepare a weekly recap of my projects” can open an editable teaching draft after two occurrences at least a day apart. Three consecutive daily or weekly requests within a 30-minute clock window also offer a schedule to review. The proposed time is the middle of those three local times. No background job starts before confirmation. Current routines and matching saved steps suppress duplicate proposals. Review access and inputs separately before using a copied task.

These are local pattern checks. They omit restricted, side-thread, scheduled, team-step, tool and cloud turns. A filter catches common credential patterns but cannot identify every secret. This feature performs no additional model calls or training.

## 25 · Access away from the Mac

Follow [self-hosting](self-hosting.md) for a Linux controller, scheduler and database with restart policies. A remote **screen** alone does not move scheduled work. Keep the owner launcher on the host. For a trusted second desktop use the SSH tunnel in that guide. For a phone use the [private companion setup](mobile.md#private-phone-access).

### Second Linux screen

An optional SSH configuration named `remote-computer.conf` belongs in the packaged app's data directory (`~/Library/Application Support/Personal AI Preview`) or in the development runtime directory (`.lab`). Only configure a trusted personal Linux guest prepared with the same desktop dependencies and accounts as the local guest. The SSH login must already be authorized to run the display helper as the relevant guest user. There is no automated account creation on the remote path. Do not grant general sudo access to untrusted users.

Use a mode-600 SSH config with alias `anybot-computer`, a private address, the intended user, a preverified known-hosts file and a dedicated identity. Restart Posse after configuration. In a private viewer select **Remote computer** or **This Mac**. Return control before switching. Each target has its own generation, input token, browser profile and files. Nothing is copied automatically. A failed connection leaves the selected target unavailable. The shared login, bot-directed computer actions and rehearsal stay on the local runtime. A second SSH connection to the same guest account cannot create another independent desktop. Different displays on a shared kernel do not provide hostile-tenant isolation.

## Verification record

| Area | Observed outcome |
| --- | --- |
| Local chats and delegation | Five local engines replied. Custom delegation returned a summary. Parallel team work, pause, recovery and budget tests passed. |
| Connections | All five engines completed public Microsoft Learn queries. Local Grafana and provider fixtures covered access, revocation, provider failure, model discovery and consent. No paid request was sent. |
| Recovery | Forced worker termination reconnected and preserved the interrupted state. Upgrade from 021 to 040, rollback, duplicate delivery suppression and schedule catch-up passed. |
| Personalization | The browser opened a teaching draft and surfaced a repeat schedule. SQL fixtures checked source suppression, sibling denial and shared recall visibility. A cloud-configured bot answered locally without a usable API key. |
| Computer and mobile | Real Linux guest takeover and handback, stale input rejection, live browser input, SSH display selection at the controller, compact touch events and offline chat recovery passed. The second SSH path used the same disposable guest. |
| Pairing and alerts | A temporary TLS certificate exercised the private proxy. The controller refused replay, wrong ticket, wrong bot, revoked device and missing file permission. A test receiver observed one push claim. Chromium handled synthetic Web Push. Expo exported iOS and Android bundles. |
| Self-hosting | Offline ARM64 Compose restored chat, Library and team history with grants disabled, refusing overwrite and corruption. Emulated x86-64 checked upgrade, pairing and single catch-up failure with a deliberately absent model. |

Run `npm run build`, `npm test`, `node lab/upgrade.mjs`, `node lab/ui.mjs` and `CHECK_COMPUTERS=1 TEST_SECOND_DISPLAY=1 node lab/live.mjs --personal` on a prepared test Mac. Run live suites serially with one flag per invocation. Related flags are `--daily`, `--engines`, `--learn`, `--integrations`, `--team`, `--experience`, `--routines`, `--computers` and `--mobile`. Use `CHECK_COMPUTERS=1` for the last two and the native desktop check.

Actual macOS login, a physical phone, live provider authentication, real push delivery, a second physical host and an off-site VPN remain unverified. These checks require the owner's device or external service configuration. No customer accounts, public beta, hosted relay, managed VPS or billing infrastructure were created.

The annotated Git tag `desktop/personal-anywhere` points to `0d6bed9`. A clean private clone passed all 57 unit tests and reproduced the packaged web, controller and adapter digest. The packaged Apple Silicon app authenticated both initial engines, exercised the Linux viewer and checked integration installation, use, removal and JSON export. The native run emitted a sandbox extension warning before verifying the export. This comparison does not imply identical native signatures or a signed distribution build.
