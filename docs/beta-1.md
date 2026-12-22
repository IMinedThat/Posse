# Posse 0.1.0-beta.1 · private candidate

This is a release rehearsal. No public release, signing service, hosting account, paid infrastructure or update channel has been activated.

[Watch the local walkthrough](images/posse.mp4) · [Self-host a workspace](self-hosting.md) · [Explore the architecture](architecture.md)

## 29 · First use

On a dedicated Debian 13 server run `sudo ./posse install --install-deps` from a reviewed checkout. Use `sudo env POSSE_SCREENS=1 ./posse install --install-deps` to include the optional computer. Read the host changes in the [guide](self-hosting.md#optional-computer) before opting in. If Docker Engine, Compose v2 and the prerequisites are already installed use `./posse install`. No remote shell installer is required.

The first run sets up local inference and both core engines. The browser distinguishes owner access from a scoped chat invitation. The Chief of Staff starts on the local model. Stay local without a key or open **Settings → Connection** to connect a provider. The provider flow explains the next step as you choose a credential, unlock the vault and select a model. A local model can return plausible but incorrect responses.

## 30 · Chat, delegation and integrations

Try “Split this across my team: compare Paris and Rome in one sentence, then write a short travel tip.” Add a writer bot for a second specialist. The example uses local inference on the owner's machine. The walkthrough is a sped-up capture with disposable sample data. It names two bots directly, then adds a schedule, saves a note and searches Marketplace. It has no voice-over. The UI shows progress, keeps unread badges after temporary banners clear and hides controls for finished plans. Explicit routing accepts parallel work and dependent steps. Automatic routing remains opt-in and uses role matching. Ambiguous automatic assignments fall back to the original chat.

The direct catalog adds [LangChain](https://docs.langchain.com/oss/javascript/langchain/mcp), [MCP documentation](https://modelcontextprotocol.io/mcp) and [Svelte](https://svelte.dev/docs/ai/remote-setup). Exact URL and tool matches get a search box or a no-input action. Custom tools retain their own input format. The client still checks the published read-only annotation, pinned tool schema and bot grant. These checks are not a guarantee of how a third-party service behaves. Five real catalog reads passed, including Cloudflare and AWS. A server without a compatible read-only declaration was deliberately left out.

![Work divided between two bots, with both parts done and one combined reply](images/team.png)

![Marketplace with direct services and optional managed connections](images/marketplace.png)

There is no general native communications suite, live meeting client, approved generative media workflow or complete external chat-channel suite. The scope of this candidate is single-owner personal use.

## 31 · Reliability and review

- A mount-free ARM64 Debian 13 VM started without Docker. An initial package lock exposed a provisioning race. The dependency installer now waits up to three minutes for dpkg. The new installer started the controller, database and local engines. The optional computer installer enabled real viewing, takeover and rejection of stale input. An image update retained history. The 0.5B model answered a factual check incorrectly. A fresh workspace with both models selected 1.5B for the same question and returned the expected city. This single example does not measure overall accuracy.
- A three-minute server test performed 120 rounds of simultaneous authenticated protocol, roster, task-count and unauthorized requests. A controller restart occurred during the run. Every round returned the expected permissions and workspace ID. The 95th percentile was 16 ms per round on local loopback. This is a short test, not evidence of overnight operation or off-site performance.
- On the Mac, the choice, beta, daily, team, personal, routines, computers, mobile and experience suites passed sequentially. The walkthrough ran against a separate temporary workspace. Coverage includes five engines, crash recovery, duplicate schedule suppression, scoped device access, two simultaneous displays, keyboard navigation and a compact layout. Real Microsoft Learn and catalog requests use public documentation queries. No personal provider session was used.
- Both npm audits reported zero known findings at test time. The release inventory includes 241 app, 500 Expo, 221 Apple Silicon Rust and 71 Hermes Python entries. It excludes parts of the native distribution. Seven Python distributions lack a short license field. Review the actual packages and optional engines before bundling them for distribution.
- Tests use isolated data. They cannot establish real overnight sleep and wake, actual provider sign-in and billing behavior, off-site connectivity, physical push delivery or native x86-64 reliability. Arrange independent security review before a public launch. Automated checks and author review do not count as that independent assessment.

## 32 · Release engineering

The managed preview uses optimized Rust and a Swift executable. The in-app version is the base version 0.1.0. The private candidate designation identifies the release rehearsal. The native smoke test covered Codex, Hermes, the unread badge, drag and context menus, computer control, an MCP read and JSON export. The package inventory verified 21,324 files and links locally. A clean-clone digest compares the web, controller and adapters only. It does not certify third-party runtimes or byte-identical native builds.

Run `bash deploy/release/source.sh` from a clean reviewed commit to generate a private source archive under build/release. It uses git archive and adds the [Apache 2.0 text](https://www.apache.org/licenses/LICENSE-2.0), draft NOTICE and source commit ID to the review copy. It contains no .git history or local workspace. The authorized repository owner must review notices and approve public licensing and publication before distribution. Older Git history contains personal identity and machine metadata. A clean public source snapshot preserves private history separately. Never change the existing repository's visibility as part of this script.

For the desktop release follow [the operator checklist](release-operations.md). Developer ID signing, notarization, a signed production installer, an independent review and a real update channel remain outstanding. Commercial hosting follows official release.

### Reproducing the private candidate

The annotated tag `desktop/private-beta-1` points to `7ce9133`. Both a clean private clone and the extracted source archive built and passed 63 tests each. The clone reproduced the packaged web, controller and adapter digest. The first hidden macOS launch check stalled after a bot reorder. After the test explicitly selected the intended conversation, both the direct package check and two macOS launches passed. macOS logged a sandbox extension warning during export, but the check verified the downloaded JSON. This local build has no distribution notarization.

## Second private candidate

The private tag `desktop/private-beta-2` identifies `307fb65`. No release version or public visibility change is implied. The [operator procedures](release-operations.md#private-candidate-checks-after-beta-1) cover the new checks.

- A fresh private clone reproduced the portable digest. The clone and the extracted source each passed 65 tests. Two separate exports on this Mac yielded SHA-256 `eac972e1c6bd1c90c4f146b20007bb031d5a653e46195706b9ab61f055702c79`. The neutral ownership and path checks cover the new archive only. Prior development history still contains personal metadata.
- Side chats restored separate drafts after controller restart and browser reload. The scroll check restored the reading position after hiding and reopening the right panel. Side chat read markers are per device.
- A hidden Mac check timed out once despite two saved replies. The exact cause was not established. The client now recovers silent event streams from the last cursor. A test dropped downstream data and verified a single send and a single recovered turn.
- The final Mac package passed the native computer check, including manual takeover, Codex and Hermes replies, direct MCP access and verified JSON export. The export still logged a macOS sandbox warning. The second launch through macOS passed. All 19,532 files and links matched the pre-launch inventory after relaunch. Before the bytecode fix, relaunch wrote 33 local-path cache files into the bundle.
- The accelerated 1,000-round desktop test took 13 seconds. It checked the workspace identity, task access and denial of unauthenticated requests. One local reply and an unsent draft survived five orderly stops and four forced worker exits. The 95th percentile of request rounds was 2 ms on loopback, excluding restart time. This does not establish overnight reliability.
- Production npm audits of the app, Expo and optional engine locks reported no known findings. The updated inventory includes 25 optional engine and 40 model runtime components. Distribution still requires independent security review, notice review, Apple signing and notarization, a production update channel and testing on additional hardware. Do not publish this repository or distribute the private package.

## Third private candidate

The annotated tag `desktop/private-beta-3` points to `6af0487`. This remains a private preview. The release designation and app version have not changed.

- The clean private clone and extracted source each passed 68 tests. The clone reproduced the web, controller and adapter digest. Two review exports had SHA-256 `e7850ef3c371acc5f732517df2fc33485ba3078ca3b5171b76ccd885f881f26a`.
- The contrast test checks all 16,777,216 custom tints. `node lab/portrait-colors.mjs` also tested the ten rendered shapes in Chromium, including the contrasting center of the earlier Weave symbol, color history, reset, pointer tracking and reduced motion. The initial rendered test exposed a three-digit color parsing error that the six-digit sweep missed.
- The packaged launcher passed live Linux takeover, local Codex and Hermes replies, direct MCP access and export. A second launch through macOS verified the JSON despite the existing sandbox warning. The file inventory matched across 19,535 entries after relaunch. The native smoke ports are now separate from browser endurance tests.
- See [dependency verification](release-operations.md#mac-dependency-verification) for model and Tokenizers hashes, 221 Rust notice entries and outstanding attribution questions. Eleven initial scanner matches were checksums adjacent to tokenizer filenames. Explicit SHA-256 fields removed the ambiguity. The full scan passed without rule exceptions. Staging with the final manifests produced identical bundled notices.
- The long desktop endurance run started before this candidate in the development checkout. A restart can load newer controller code. Treat it as a continuity exercise across builds, not an overnight test of a frozen tag. The new native ports do not change the browser test ports.
- No valid Apple distribution identity was available locally. Independent review, notarized builds, production update delivery, external provider validation and physical hardware checks remain open. No public release was authorized.

## Linux recovery rehearsal

Two mount-free Debian 13 ARM64 VMs exercised encrypted transfer between separate Docker hosts. The replacement recovered a known Library file and generated a different workspace ID and database password. Chromium paired through a loopback SSH tunnel, rejected code replay, saved a local Codex reply across reload and a full Compose restart, and rejected access after logout. Qwen 0.5B answered “Florence” for Italy’s capital. The chat transport passed and the answer was incorrect.

The rollback drill replaced a labelled controller image and restored its exact prior image ID in a new project while retaining the source volumes. It also checked concurrent maintenance refusal, a repeat update without another snapshot, an invalid image reference, and startup refusal after a failed Library extraction. A second controller without a published port initially reported readiness using the first controller’s port. Startup, doctor and login now verify a fresh challenge against the selected controller. All three rejected the mismatched workspace on retest.

The offline upgrade drill exercised schema 009 through 040, both engines, team work, schedule catch-up, history, Library data, disabled grants and rejection of a damaged snapshot. These drills used current application code built with a cached engine runtime and preloaded images. They did not exercise a fresh production Dockerfile build, OCR, x86-64 hardware or live provider reauthorization.

## Fourth private candidate

The Mac build now stages 32 controller packages and, in the full test configuration, nine optional engine packages. The [runtime inventory](release-operations.md#mac-runtime-inventory) matches package metadata to both lockfiles and checks notice fingerprints. The optional engine folder fell from 481,204 to 302,016 KiB on the test Mac by linking identical OpenCode binaries and excluding unused Keytar builds.

The new native scan found six Windows launchers under Python's bundled pip. The Mac staging step now omits those files. All 292 native binaries detected in the rebuilt app include ARM64. The privacy scan checked 17,780 files. Native smoke tests covered Codex, Hermes, connector installation and removal, and a verified JSON export. macOS logged a sandbox extension warning during the export. The file was readable and passed the content check. Recheck that flow on a signed build.

The packaged Gemini and OpenCode commands reported versions 0.74.1 and 1.19.6 in an empty home. The native Keytar module loaded without accessing credentials. These checks cover loading only. Provider login, independent review of compiled dependencies, Apple distribution signing and notarization remain outstanding. The 71 automated tests include notice omission and tampering, dependency selection and a native launcher check.

## Debian source install and update

A fresh, mount-free Debian 13.8 ARM64 VM with 3 vCPUs, 3 GiB RAM and a 17 GiB virtual disk started without Docker. The private beta 4 source archive (`50ecf4c`) installed with `sudo ./posse install --install-deps`. This run built the stock Dockerfile from scratch, including llama.cpp, Codex, Hermes, Tesseract and Poppler. No application image, database volume or model was copied from another host.

Chromium paired through a private loopback SSH tunnel. The server rejected owner code replay, extracted text from PNG and PDF uploads, saved a local reply across reload and rejected access after logout. An in-place update using the new scripts and worker detected the core engines, reused ten cached build layers, recorded the original image, retained the workspace owner and preserved the browser conversation. Startup replaced the old launcher with a pairing shortcut and the container removed its old HTML file. Old copies of a permanent launcher can still authenticate.

The small model missed the capital question again. The revised downloader fetched and verified all 67 chunks of the larger model separately. A fresh project using both verified models and the local Docker cache selected Qwen 1.5B and answered “Rome”. That example tests routing and persistence. It is not a general accuracy evaluation. The optional engine configuration was exercised with command fixtures only. No third-party provider account was used.

Two inventories of the updated controller matched byte for byte and validated against the [CycloneDX 1.6 schema](https://cyclonedx.org/schema/bom-1.6.schema.json). The 676 entries included 363 npm packages, 234 Debian packages, 77 Python distributions and two runtimes. See [inventory scope](release-operations.md#linux-installer-and-controller-inventory) before using the report for distribution review.

## Fifth private candidate

A disposable source checkout on the development Mac installed the web and optional CLI dependencies, created two fresh Python environments and verified 71 Hermes and 40 MLX packages. It reused the host toolchains, public model cache and local package caches. An interrupted Grafana connector download stopped the initial build. The revised downloader retrieved and verified that archive on retry.

The updated packager ran with a nonfunctional Codex wrapper first on PATH, the verified npm archive in its cache and a custom Hugging Face cache path containing a space. The native executable from that archive matched the standalone binary byte for byte. The app opened in a disposable workspace and exercised Codex, Hermes, connector installation and removal, and JSON export. The export content passed despite the previously observed WebKit warning. The managed output passed the Mac tool and model checks, npm and Rust inventories, native architecture checks and local path scan. This was a build from a clean source tree on an existing development machine. A clean signed installation on another Mac remains open.
