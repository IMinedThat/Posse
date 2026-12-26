# Release operations

All scripts in this checkout operate locally. They do not publish a release or change repository visibility. Do not upload candidate artifacts to third-party services without approval.

## Private preflight

1. Run `npm ci`, `npm run build`, `npm test`, `npm audit`, the mobile audit and the [candidate scenarios](beta-1.md). Run `node lab/inventory.mjs` on a prepared Mac. Review the license and origin of every bundled engine, model, font, asset, browser and native library. Retain the MIT notice for the Bloub flat entry. Pin the MIT-only 1.0.0 package. Keep the plush entry excluded. Recheck the license before upgrading.
2. Run `gitleaks git --redact=100 --log-opts=--all .` and review personal information separately. Secret scanning does not detect ordinary names and private host metadata reliably. Inspect all screenshots, examples, video frames and links. Review the private source archive contents and extract into an empty directory for a fresh test. Do not publish private Git history.
3. For a service endurance check use a disposable Linux install, a private tunnel, and pipe the output from the server's `./posse login` directly into `node lab/server-soak.mjs 120` on a trusted test machine. This issues four requests per round with 1.5 seconds between rounds. Use 16000 rounds for a longer run within the 24-hour session lifetime. Confirm authorization after controller restarts. On physical hardware exercise sleep and wake, notification delivery and external reconnection separately.
4. Only after owner approval, prepare a reviewed release tree with root LICENSE and NOTICE, clean identity metadata, security reporting and an annotated release tag. The private preview tag is not a public version. Install Gitleaks locally. For a source-only beta run `sh deploy/release/check.sh --source-only` on the separate distribution checkout. It checks the source tree, history, tag, license, notices and secret scan. Review launch wording in README and CONTRIBUTING, confirm private vulnerability reporting works and document tested platforms before publication. For a Mac distribution run `sh deploy/release/check.sh "/path/Posse.app"` for all source and Mac checks. Neither command grants approval to publish. Both intentionally fail on private development history.

## Automatic updates

Packaged apps with an update channel update themselves. `controller/updates.ts` looks 15 seconds after a start and every four hours, downloads in the background and keeps the new app ready next to the old one. `controller/desktop.mjs` puts it in place after the window and the database have closed, either on quitting or on **Restart**. Before that it copies the database to `before-update` in the workspace. `controller/update.mjs` holds every check:

- `latest.json` is signed with the publisher's Ed25519 key. It names the build, version, address, size and SHA-256 of one `Posse.dmg`. Redirects are refused for this file and followed only over HTTPS for the download.
- The download must match exactly, the app in it must be sealed, be Posse and have the announced build number, and that number must be higher than the installed one.
- Nothing is replaced while another copy of the app is open, from a disk image, or where the person can't write. The page then offers the download instead.

The private key is in the publisher's login keychain under “Posse updates”. `node --import tsx deploy/release/publisher-key.mjs` made it, once, and wrote [publisher.pub](../deploy/release/publisher.pub). Never print it or put it in a file inside the checkout. Whoever has it can put code on every Mac that runs Posse. Without it nobody can be updated, and people have to download the next version by hand.

`latest.json` lives alone on the `updates` branch of the public repository, so replacing it is the last step of a release and never changes the source history.

1. Raise the version in `src-tauri/tauri.conf.json`, the README and `deploy/mac/get.sh`.
2. Build from the public tree with a higher build number and the channel:

   ```sh
   export POSSE_BUILD_NUMBER=3 POSSE_PUBLISHER_KEY=deploy/release/publisher.pub
   export POSSE_FEED=https://raw.githubusercontent.com/IMinedThat/Posse/updates/
   npm run package:mac
   node deploy/release/channel.mjs build/current/Posse.app
   bash deploy/mac/download.sh
   ```

3. Rehearse with `node lab/update-app.mjs build/current/Posse.app`. It updates a throwaway copy twice with a throwaway key, and shows no window. `npm test` runs `lab/update-https.mjs`, which tries forged, changed, older and foreign updates.
4. Publish the GitHub release. Then sign what was published, and check the address in it by downloading it:

   ```sh
   security find-generic-password -s "Posse updates" -a publisher -w |
     node deploy/release/sign-feed.mjs build/download/Posse.dmg \
       https://github.com/IMinedThat/Posse/releases/download/v0.1.0-beta.3/Posse.dmg \
       build/release/latest.json
   ```

   It refuses an app that doesn't trust the same key, because that would strand everyone on it.
5. Put `latest.json` on the `updates` branch. Everyone gets the version within hours, so do this last. To stop a bad release, publish a fixed one with a higher build number. An older one is never installed.

## Apple signing

A distribution with an Apple signature also needs a Developer ID Application identity and a Developer ID Installer identity. Keep the three variables above set for `deploy/release/check.sh` and `deploy/release/installer.sh`. Both compare the approved build number, address and public key with the app, and check the bundled update code against the checkout. Private previews without a channel deliberately fail this distribution check.

Follow [Apple's distribution guidance](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution). Review entitlements and nested executables, enable hardened runtime, sign nested code inside out, then sign the app. Check signatures, notarize and staple the approved build. The current native dependency layout must pass these checks on a clean Mac before shipping. The packaging script does not silently sign, submit or notarize anything.

Run `bash deploy/release/installer.sh "/path/Posse.app" "Developer ID Installer: …"` with the verified app. Notarize and staple the resulting package separately after approval.

## Private candidate checks after beta 1

Run `node lab/live.mjs --branches` and `node lab/live.mjs --stream-recovery` sequentially after a build. They share the disposable desktop port. The first checks side-chat drafts across a restart and reading position across a panel close. Drafts are stored as plain text in browser storage, like the main composer. The second drops downstream packets after synchronization while keeping the request open. On an advertised stream the controller sends idle comments every four seconds. After fifteen seconds without any bytes the client reconnects from its event cursor. The test checks that the original prompt was sent once.

Use Python 3.9 or newer for release preparation. The source exporter builds fresh tar headers with neutral ownership, fixed timestamps and normalized executable modes. It checks the extracted tree for private files, links and home paths. Generate it twice and compare the SHA-256 values on the same toolchain. Do not distribute earlier review archives. The archive is a private review copy with draft notices. It does not change repository licensing or erase private Git history.

The Mac packager builds Rust outside the user's home. Current bundles omit Python and local model weights. Modified Mach-O files receive local ad hoc signatures only. Before promotion and installer creation the privacy check scans staged files for the building user's home path, rejects escaping links and checks for regenerated caches. This cannot identify all personal content, especially historical names, older builder paths, pixels and other embedded metadata. A manual review remains necessary.

The inventory now includes the optional engine lock and the local model Python environment. For missing short license fields, `deploy/release/license-texts.json` maps reviewed license file digests to identifiers. A changed text requires another review. The current review also identifies ptyprocess (ISC), resvg_py, socksio and tomli_w (MIT) from license text hashes. Missing license files still require review even when metadata declares a license. Earlier checks identified agent-client-protocol (Apache-2.0), Jinja2 and prompt_toolkit (BSD-3-Clause), markdown-it-py, mdurl and wcwidth (MIT), and pathspec (MPL-2.0). The model environment also includes safetensors (Apache-2.0). The Tokenizers wheel lacks its own license file. The pinned upstream text and exact wheel checks are described below. Review redistribution obligations alongside native binaries, bundled engine internals and model revisions before approving notices. A component list is only an input to that review.


Run `node lab/live.mjs --endurance` on a prepared Mac to exercise the embedded controller through five graceful stops and four worker crashes. It uses 1,000 rounds of roster, task and unauthenticated checks with one real local reply and an unsent draft. Add `--overnight` for 16,000 rounds spaced 1.5 seconds apart. This uses the shared test port, a disposable workspace and local inference. Avoid simultaneous desktop checks. It does not replace the Linux server endurance check or physical sleep and wake testing.


## Mac dependency verification

Run the following from the repository root on the prepared build Mac. These commands run offline. Each exits unsuccessfully on missing or changed notice content.

```sh
res="build/current/Posse.app/Contents/Resources"
node deploy/mac/rust-notices.mjs --verify "$res"
cmp public/third-party/bloub.txt "$res/third-party/bloub.txt"
```

Only for historical bundles with Python and local inference, run these additional checks on the unsigned app. Set `res` to that bundle’s Resources directory.

```sh
python3 -I deploy/mac/models.py --verify "$res"
python3 -I deploy/mac/python-notices.py --verify "$res"
python3 -I lab/python-notices.py "$res"
```

- The [0.5B](https://huggingface.co/mlx-community/Qwen2.5-0.5B-Instruct-4bit/tree/a5339a4131f135d0fdc6a5c8b5bbed2753bbe0f3) and [1.5B](https://huggingface.co/mlx-community/Qwen2.5-1.5B-Instruct-4bit/tree/8b403126fc14f14cfc99bb4cfa72ecbc129ea677) MLX revisions supply nine files each. The model manifest records SHA-256 after comparing the upstream LFS digests and Git blob IDs with local files. The packager rejects missing, additional and changed model files. This check covers the Mac snapshots only.
- The [Tokenizers 0.23.3 distribution](https://pypi.org/project/tokenizers/0.23.3/#files) was compared with the installed Apple Silicon wheel. Its [upstream license](https://github.com/huggingface/tokenizers/blob/v0.23.3/LICENSE) matches the staged Apache text apart from whitespace. The manifest records the wheel hash and 30 extracted file hashes, excluding the installer-generated RECORD. Staging checks the native extension before signing. Later checks require its presence and rely on the separate code-signing gate for signed Mach-O bytes.
- The packaged Python inventory covers MLX and pip in the base runtime. Review the separate Hermes inventory for source installations and Linux images. The bundle retains original license files and lists their relative paths in `third-party/python-notices.txt`. Compare the hashes in `deploy/mac/python-terms.json` against the proposed runtime before updating that file. The check compares distribution names and versions, license paths and text. It does not hash every dependency's source or resolve native transitive licenses.
- The [SentencePiece 0.2.3](https://pypi.org/project/sentencepiece/0.2.3/#files) and [Kernels 0.19.3](https://pypi.org/project/kernels/0.19.3/#files) Apple Silicon wheels have no standalone license files. Their [SentencePiece](https://github.com/google/sentencepiece/blob/v0.2.3/LICENSE) and [Kernels](https://github.com/huggingface/kernels/blob/v0.19.3/LICENSE) license texts match the staged Apache text after whitespace normalization. The index includes Darts Clone and libsais notices from the SentencePiece source distribution. For a revision change, verify the PyPI archive digests, inspect upstream notices and compare extracted files with `deploy/mac/python-wheels.json`. Exclude the installer-generated RECORD. The signed gate allows different bytes for the three wheels' native extensions only after the unsigned build check. Verify the app signature separately.
- The local failure rehearsal copies only the relevant metadata, notices and wheel files to a temporary directory. It changes a version, wheel contents and the generated notice index and removes the Python license. Run it on the unsigned app. It leaves the original bundle untouched.
- Cargo supplies the locked target graph, including build tools. Of 221 packages, 207 had top-level license or notice documents. The other 14 use pinned fallback evidence. [Dropbox's alloc-stdlib](https://github.com/dropbox/rust-alloc-no-stdlib/blob/0a81fd6928ea3b33c8cd484aa4575d50ffb98012/LICENSE) supplies its BSD text in its repository. The selectors source references [MPL 2.0](https://www.mozilla.org/en-US/MPL/2.0/). The 12 [objc2 family crates](https://github.com/madsmtm/objc2/blob/7b1abfd750a2cacaea71d6a56ecfb83cb7de560b/LICENSE.md) share the same upstream licensing explanation across five revisions. It references MIT and flags Apple SDK questions. The included [MIT terms](https://github.com/spdx/license-list-data/blob/v3.26.0/text/MIT.txt) omit the unfilled template line. Verify attribution, Apple SDK terms and any source availability obligations in the independent review. The index records evidence, not legal clearance.
- The native smoke client and its disposable database use loopback ports 4328 and 55448. Browser tests still share ports 4318 and 55443. Never run two instances of the same suite simultaneously. Production ports are unchanged.

## Local reply checks

On a prepared Mac with the 1.5B model installed, build the UI and run `node lab/live.mjs --reply-limit`. A long counting task should reach the generation limit. Check that the partial answer and one warning survive reload.

From the source root with a freshly built Linux controller image and the offline Qwen weights, compare streaming output and token counts against llama.cpp on the same CPU. This includes a two-token limit and normal stops.

```sh
docker run --rm -i --network none --read-only --user node --cap-drop ALL \
  -v "$PWD/.lab/models:/models:ro" --entrypoint /app/.lab/env/bin/python \
  personal-ai:dev -IB - /models/qwen.gguf < lab/linux-usage.py
```

The Linux offline rehearsal also checks that completed runs store positive token counts and zero estimated fees in PostgreSQL.

## Linux recovery rehearsal

Use an empty, disposable Linux machine with Docker Compose, curl, flock, age, the local controller image tagged `personal-ai:dev`, PostgreSQL 17 Alpine and the verified small model. Leave ports 4319 and 55444 free. Run `sh lab/rollback.sh` from the checkout. The script creates temporary projects and deletes their volumes on exit. It exports while the controller is running a different image from the development tag, changes the installed build, then checks the exact image and Library file after rollback and encrypted import. It also checks mismatched image records, interrupted recovery, the legacy three-file encrypted archive and a missing image followed by an explicit replacement. These tests use two local images with identical application code. They exercise image selection and recovery mechanics. Test schema compatibility separately when changing releases. Run `sh lab/offline.sh` separately for the older schema and offline workload.

For a migration test, create a known Library file and an [encrypted export](self-hosting.md) on the first machine. Prepare a second machine with the compatible images, model and launcher. Transfer the encrypted export and supply its identity privately. Do not copy the database password, owner key or volumes. Import into an unused project, run `./posse up` and `./posse doctor`, compare the file, and confirm the workspace ID and password changed without printing them.

Forward the destination's loopback port 4319 to the same unused local port over SSH. Pipe a fresh destination login directly into `node lab/self-host.mjs --chat`. After bringing the destination down and up, use a fresh login with `--restored`. Record model accuracy separately from persistence. Use `--exercise` for the additional OCR and PDF checks on a full image.

## Mac runtime inventory

Run these against the managed output after packaging and again against the signed candidate before distribution.

```sh
app="build/current/Posse.app"
node deploy/mac/npm-notices.mjs --verify "$app/Contents/Resources"
python3 -I lab/mac-native.py "$app"
```

The Mac controller ships the locked dependency tree rooted at embedded-postgres, pg, pg-boss, ipaddr.js and tsx. Review this list when adding a server import. Vite generates separate web notices. The optional CLI installation uses its own lock. The installer and release check compare the packaged npm metadata, notice text and recorded hashes against the checkout. Check changed license or notice files against the actual distribution before updating `deploy/mac/npm-terms.json`. The integrity fields identify npm archives and do not authenticate extracted binaries.

The generated `third-party/npm-notices.json` includes the license sections from pgpass and pg-types, the nested winpty notice and the [PostgreSQL 19 copyright](https://github.com/postgres/postgres/blob/REL_19_0/COPYRIGHT). Platform packages for esbuild, OpenCode and node-pty refer to their matching parent distribution terms. OpenCode's native package has no separate license declaration. Its parent notice does not establish licensing for every dependency compiled into that executable. Gemini's optional @github/keytar dependency is marked deprecated in the lockfile. Review replacement or removal before distributing the bundled engine.

The native report in `build/inventory/mac-native.json` records relative paths, file hashes, sizes, architectures and minimum macOS versions. The release check compares the app’s minimum system version with the declared target of 15.0. It examines the arm64 load commands for every detected Mach-O file, including extensionless tools. Missing targets and binaries requiring newer systems fail the build. Repeat a real launch and local chat on the oldest supported system before declaring compatibility. The load commands alone cannot establish that all OS APIs are available. Compare before and after signing, allowing for changed signatures. Inspect embedded PostgreSQL libraries, Python extensions, native tools and engine binaries individually. This report does not inspect statically linked components or establish redistribution rights.

## Linux installer and controller inventory

On Linux, run `python3 -I lab/model-download.py` from the source directory with curl, util-linux and coreutils. It serves a disposable local model fixture and tests an ignored range request, resumption, digest failure and offline reuse. The check does not need a provider or download model weights. Run `npm test` separately to check engine detection, fresh sizing and interrupted setup.

On the Docker host run `sh lab/linux-inventory.sh` as the same operator who installed Posse. Set `PAI_PROJECT` for an alternate project. The script uses the pinned controller or the development image before first startup. You can also supply a trusted local image ID. It runs that image with networking disabled, a read-only filesystem, no workspace mounts and the unprivileged application user. It never pulls a replacement image.

The CycloneDX report under `build/inventory/linux-<architecture>.json` records the selected image ID, Node and the inference Python runtime, installed Debian packages, npm trees and both Python environments. Generate it again for every architecture and optional engine configuration. Compare reports before upgrades. The image contains development tools as well as runtime dependencies. The inventory excludes the separate database and host, external models and browser profiles, and libraries embedded inside compiled binaries. It does not assert reproducible Linux image digests, vulnerability clearance or license approval.

### Linux Python dependency checks

The controller build requests CPython 3.12.16 and uses the pinned uv bootstrap wheel. The files under `deploy/linux` identify permitted Python artifacts for Debian Bookworm ARM64 and x86-64. The runtime list covers inference. The optional Hermes installation uses CPython 3.14.11, upstream uv.lock and the versions in `deploy/hermes-packages.json`. The inference binding builds from the checked llama-cpp-python source archive. Its isolated Python build dependencies have a separate set of constraints. Include Ninja when updating them. The backend can request it dynamically even when the initial dependency resolution succeeds. The pinned uv release marks build dependency hash checking as experimental. Repeat a clean build when upgrading uv. System compilers and Debian packages remain separate build inputs.

After generating the inventory, run the following from the matching source checkout with Python 3.9 or later. Substitute `amd64` for `arm64` on x86-64.

```sh
python3 -I lab/check-linux-lock.py build/inventory/linux-arm64.json
```

This compares the interpreter, uv, inference and, when present, Hermes packages against the pinned versions. An image has all of the Hermes lock or none of it. A missing, extra, duplicated or changed runtime package fails review. The inventory cannot verify the original download hashes. The installers check those during a fresh build. Keep the image ID alongside the inventory.

For a dependency refresh, resolve the complete Python environment for both architectures with the pinned uv tool. Review transitive changes and verify the SHA-256 values against the release artifacts. Accept only the applicable Python 3.12 Linux wheels and approved source archives. Review the build requirements from the source distribution separately. Rebuild on both targets and exercise local inference, integrations, restarts and recovery before widening support.

## Mac native tools

The packager verifies the Node 22.23.4 archive and extracts only the executable and license. A local Codex executable is eligible only when its SHA-256 matches the pinned native binary. Otherwise staging uses the [Codex 0.179.0 Apple Silicon npm distribution](https://registry.npmjs.org/@openai%2fcodex/0.179.0-darwin-arm64) and checks the archive against the pinned SHA-512 before extracting the executable. CLI wrappers, optional voice libraries and additional helper binaries are excluded. Test any new engine mode for helper dependencies before enabling it.

On an unsigned candidate run `python3 -I deploy/mac/tools.py --verify "build/current/Posse.app/Contents/Resources"`. Retain the digest report for the reviewed candidate before signing. Signing changes Mach-O bytes, so the signed checks verify the regular executable paths and notice text and rely on the separate signature gate. A signature alone does not establish that the signed payload came from the reviewed build.

The packaged [Codex license](https://github.com/openai/codex/blob/rust-v0.179.0/LICENSE) and [NOTICE](https://github.com/openai/codex/blob/rust-v0.179.0/NOTICE) are from the pinned release. The Ratatui text came from the 0.30.2 crate after comparing its checksum with the [upstream lockfile](https://github.com/openai/codex/blob/rust-v0.179.0/codex-rs/Cargo.lock). Review other compiled dependencies separately. The connector downloader verifies each temporary file before promoting it into the cache. Move an invalid cached archive aside before retrying.

## Prepare a source review without private project history

For a local rehearsal, install Gitleaks and run `bash deploy/release/rehearse.sh` from a trusted clean checkout. It scans history, exports twice, compares the archives and checks the licensed README. It installs dependencies and runs build, tests and source preflight in a temporary repository with a fictional author and tag. Only the private archive survives. The export changes the README status and license wording without changing your checkout.

Keep the development repository private. Changing its visibility would expose internal planning documents, commit identities and old versions of files. A standard GitHub source download from this repository also includes internal documents. Use `bash deploy/release/source.sh` from a clean, trusted checkout to prepare a local review archive. No step in this procedure publishes anything.

1. Inspect the selected root files, source directories and user guides in `deploy/release/scope.py`. Review each new source or fixture before adding its exact path to the sorted list in `deploy/release/source-files.txt`. Remove obsolete entries when deleting files. An unlisted file inside a source directory stops export. Git links and submodules cannot enter the archive. Check changes to existing text separately because the list only records paths.
2. Check new screenshots, recordings, icons and other media for personal information and permission to distribute. Review audio, pixels, embedded text and metadata locally. Only then change the relevant SHA-256 entries in `deploy/release/media.json`. A digest checks that the reviewed bytes stayed the same. It cannot establish consent or identify everything on screen.
3. Extract the generated archive into an empty directory. Run `python3 -I deploy/release/scope.py --tree .` before installing dependencies. Check the README, license, attribution, documentation links and executable modes. Run `npm ci`, `npm run build` and `npm test`. The link check covers local inline Markdown links, common HTML links and simple heading fragments. It does not contact external sites.
4. Only with explicit release approval, start a separate distribution repository from the reviewed tree with new history and reviewed author details. Keep private refs, remotes, Git configuration and credentials out. Run the preflight on that complete checkout. Shallow history and known internal documents in reachable commits fail the gate. Retain the private development history separately for rollback.
