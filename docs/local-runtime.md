# Local runtime tests

See [Self-hosting](self-hosting.md) for Linux installation, computer setup, pairing, upgrades and snapshots. See [Architecture](architecture.md) for agent and connector responsibilities.

## Desktop on Apple Silicon

For a fresh Apple Silicon checkout follow [Prepare the build environment](build-mac.md#prepare-the-build-environment) first. Use [Start Personal AI Desktop.command](../Start%20Personal%20AI%20Desktop.command) on the prepared Mac. On the prepared Mac, **Posse** in the user Applications folder opens the built app directly. The repository launcher rebuilds it. To create or refresh it after building, run `sh controller/install-launcher.sh`. Keep the project directory in place. The app starts the controller, then becomes the window, so macOS shows one app. Its log is `.lab/desktop-launch.log`. Both launchers use the same local owner, database, bot histories and port 4317. Desktop checks a running controller with a random challenge before attaching. Closing the window stops only a controller that Desktop started. Older controllers without this check must be stopped first. Save any drafts before switching launchers.

The development launcher builds [the Tauri 2 shell](../src-tauri/src/main.rs) with Cargo and the React UI with Vite. It needs the local prerequisites in [the Mac build guide](build-mac.md), Command Line Tools and Rust stable. This Mac uses a project-local toolchain in the ignored .lab directory. On another prepared Mac, use Cargo on PATH. The launcher passes the workspace key by pipe to the native process. The webview loads the loopback controller with the same fragment handoff as the web client. Navigation is restricted to that controller's root page. No filesystem or shell plugins are granted to web content.

### Separate Mac preview

On an Apple Silicon Mac, `npm run package:mac` builds and tests a private development bundle and prints its path. It includes Node, Codex, PostgreSQL and a release Tauri shell. [Hermes](build-mac.md) is an optional per-user installation. The preview uses its own workspace in `~/Library/Application Support/Posse/app`. Close the regular app first because the ports overlap. Use the regular Finder launcher for existing conversations.

Launch Services opened the packaged preview in check mode. Both engines replied and the test parsed a downloaded JSON export despite a WebKit sandbox-extension warning. Native text downloads were not independently checked. Clean-machine installation, distribution licensing, notarization, updates and Keychain storage remain open.

## Local model choices

Local Qwen replies have a 384-token generation limit. If a reply reaches it, the chat preserves the partial text and shows a separate warning. Asking the bot to continue starts a new turn. Linux counts the formatted prompt and generated token IDs as llama.cpp streams, excluding the end-of-generation marker. Mac uses MLX counters. Both record zero local model fees. These counts describe generation, not answer quality.

Each bot can choose either installed Qwen 2.5 Instruct model in the right-panel gear. Both engines use the same MLX adapter. Model and engine changes preserve the other selection, start a fresh private engine profile, clear the file-saving grant and preserve application history and Library data. The six recent exchanges still supply context. No profile change can interrupt a pending review or active run. Migration 006 records the model for each inference attempt.

The [catalog](../controller/models.ts) maps model IDs to pinned public snapshots. The source launcher and packager honor `HF_HUB_CACHE`, then `HUGGINGFACE_HUB_CACHE`, then the hub directory inside `HF_HOME` or the default cache. For a custom location, set the same absolute path when downloading and building. Packaged apps use the included snapshots. This Mac setup uses local MLX without provider credentials. A missing model is disabled. To cache a missing model on another prepared Mac, run the following from the project directory with network access. The larger model is optional and its weights are about 869 MB.

```sh
.lab/model/bin/python - <<'PY'
from huggingface_hub import snapshot_download
for size, revision in [
    ("0.5", "a5339a4131f135d0fdc6a5c8b5bbed2753bbe0f3"),
    ("1.5", "8b403126fc14f14cfc99bb4cfa72ecbc129ea677"),
]:
    snapshot_download(f"mlx-community/Qwen2.5-{size}B-Instruct-4bit",
                      revision=revision, token=False,
                      allow_patterns=["*.json", "*.txt", "*.safetensors"])
PY
```

Choose **Refresh models** in bot settings to refresh the catalog. Inference uses the local snapshot directory directly and runs offline. Model quality and accuracy need separate evaluation.

## Optional Compose database

[Compose](../compose.yaml) runs PostgreSQL 17 in a named volume with loopback port 55444. The Node controller, engines and MLX remain on the host. This gives Compose a separate development workspace under .lab/compose on HTTP port 4319. It does not migrate or replace the embedded database. Keep the workspace password file with the database volume. The supervisor uses embedded PostgreSQL 19 by default.

On a prepared Mac with Docker Compose available, run `npm run compose` and open the local launcher file printed by the worker. Stop the worker with Control-C, then run `docker compose down` to stop the database and retain its volume. For a database-only test, run `npm run compose:prepare`, `docker compose up -d --wait`, then `npm run check-compose`. Run the test suites sequentially since they share HTTP port 4318.

The development database uses a generated password and the PostgreSQL admin role. Use test data only. Production deployment needs restricted database roles, secret storage, migration and backup procedures. A session advisory lock prevents two workers from concurrently claiming the same workspace during recovery.

## Full Linux Compose stack

With Docker Compose, curl and a local checkout, run `npm run linux`. The [launcher](../deploy/linux.sh) prepares a private password, downloads and verifies the initial Qwen 2.5 0.5B GGUF model, builds the controller and starts both services. Run `./posse login` and pair at `http://127.0.0.1:4319/`. Keep the code, any older owner launchers and `.lab/compose/password` confidential. Use `npm run linux:stop` to stop the stack and retain the volumes. The Linux profile uses llama.cpp on CPU and ports 4319 and 55444 on loopback. Stop the database-only workflow first.

To repeat the [end-to-end test](../lab/stack.mjs), retain the prepared model, password and personal-ai:dev image, stop both services, install npm dependencies and Playwright Chromium, then run `npm run check-stack`. It creates and removes a unique Compose project. The ARM64 trial exercised the build, startup and test steps individually through a VM Docker wrapper. Milestone 5 also tested the launcher from a fresh workspace with cached images and the model.

## Check a provider connection

In bot settings expand **Model → Connection**. Select the account type and unlock its saved key or sign in where supported. **Find models** requests the provider’s catalog without sending a chat prompt. The picker follows additional pages for Gemini, Anthropic and ChatGPT via Codex. A Claude subscription uses the Claude Code already installed on this Mac and lists the models it offers. It displays up to 500 unique model IDs. The catalog can include models without chat access. A successful lookup does not confirm that an account can send a message or that it has available credit.

If access is denied, check the selected account and model-list permission. After a rate limit, wait before retrying. If the list is empty or unavailable and you know the model ID, enter it manually. Applying a different connection starts a fresh session and disables integration and file grants. Review those settings before sending a prompt. Remote inference may incur charges.

For local verification, `npm test` exercises provider responses and the Codex account protocol with disposable fixtures. On a prepared Mac, `npm run check-engines` checks the picker, retry messages, local engine sessions, key storage and approval flow. Use `NATIVE_SMOKE=1 node lab/live.mjs --engines` after building to use ports 4328 and 55448 while the browser endurance run uses the default pair. Keep native packaging checks stopped when using this alternate pair. These checks do not authenticate a real provider account.

## Test evidence

- The hidden Tauri check sends a real prompt through each engine and waits for replies and the right-panel avatar. Build the Rust binary with `cargo build --locked --manifest-path src-tauri/Cargo.toml`, then use `npm run check-desktop`. It uses a fresh test database.
- On this ARM64 Mac, `node lab/memory.mjs` measured 106 MiB peak sampled RSS for the debug shell and 1,111 MiB for the launcher and its descendant processes during sequential 0.5B chats. Samples were taken every 250 ms. RSS can double-count shared pages, miss brief spikes and exclude separately managed WebKit and GPU allocations. This is a development baseline.
- The Compose trial used Docker in a local Debian ARM64 Lima VM. PostgreSQL 17.12 handled migrations and pg-boss. The test killed the Node worker after the first streamed text, kept PostgreSQL alive, restarted the worker and checked that one interruption was recorded, no replay occurred and the next Codex turn completed. The temporary test database was dropped and the VM stopped. The Docker Desktop installation path remains untested.
- ARM64 Linux also passed the full local chat and restart scenario and separate display, persistent Chromium and noVNC takeover checks. These displays share one Linux environment.
- Under QEMU user emulation, Linux x86-64 passed five contract checks and the [Codex probe](../lab/architecture.ts) for streaming, resume and MCP with deterministic inference. The [source beta](source-beta.md) also exercised offline Linux amd64 inference and recovery under Rosetta. Repeat the full stack, both engine trials and display tests on physical x86-64 before claiming parity.
