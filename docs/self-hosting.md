# Self-host Posse

One trusted owner can run the web app, controller, database, inference, schedules and optional graphical desktops on a private Linux machine. There is no Posse account, relay, usage meter or required model subscription. External services still require their own access and can charge independently. Prefer a dedicated machine or VM and an encrypted disk. Do not expose Docker, PostgreSQL, the display socket or the web port publicly.

Use Docker Engine 28 or later, or a distribution with the [localhost publishing fix](https://docs.docker.com/engine/network/port-publishing/). Older engines may expose loopback-published ports to neighboring hosts on the same network. Check `docker version` on the server. The launcher warns when it cannot establish a recent major version. Keep TCP 4319 and 55444 blocked at the network boundary even when using SSH.

## Quick installation

The first build needs outbound HTTPS for Python and npm packages, system packages, container images and model downloads. Keep the image and model files available for offline use.

From a trusted checkout on a dedicated Debian 13 systemd server run `sudo ./posse install --install-deps` once. This installs Docker and utilities, enables the daemon, downloads models, builds the application and checks its health. For the optional desktop see [host changes](#optional-computer) first and use `sudo env POSSE_SCREENS=1 ./posse install --install-deps`. Run `sudo ./posse login` to issue the owner code. Never paste the code into chat or logs.

With Docker, Compose and the tools below already installed, use `./posse install` as your Docker operator. On fresh online installs with at least 4,000,000 KiB of host memory the installer selects both models. Allow about 1.61 GB of model downloads plus temporary space for assembling the files. Set `POSSE_MODEL=small` for the smaller download or `POSSE_MODEL=large` for both. The manual up command below keeps its smaller default.

The small model is useful for checking that local chat works. In repeat tests it sometimes missed simple factual questions, including the capital of Italy. For everyday use, choose the 1.5B model when resources allow and verify important answers. A healthy service means the app can respond. It does not measure answer quality.

If setup stops, check available disk space and Docker permissions. Verify both loopback ports are free and the host has access to Debian, Docker, npm, Python and Hugging Face downloads. Run the same install command again. It keeps completed model chunks and remembers the model and engine selections until the first successful startup. You can override either selection on retry. Downloads require HTTP range support. If your proxy ignores ranges, the download stops and keeps completed chunks. The model is installed only after the combined file passes its checksum. A checksum mismatch requires a clean copy of the affected public model. Never delete .lab, database volumes or a pinned image to fix a failed startup.

## Clean installation

Use a trusted checkout on Linux ARM64 or x86-64. The reference guest runs Debian 13 ARM64 with 4 vCPUs, 5 GiB RAM and a 22 GiB disk. Allow more space for long-lived files, browser profiles, image layers and backup staging. Install Docker Engine, Compose v2, curl, util-linux and GNU coreutils. On Debian 13 the host packages are:

```sh
sudo apt-get update
sudo apt-get install docker.io docker-cli docker-compose curl util-linux coreutils diffutils age
sudo systemctl enable --now docker
```

Run the following commands from the same directory as the same Docker operator throughout. Docker access is privileged. If your account requires sudo, use `sudo ./posse …` consistently, including `sudo env PAI_PROJECT=… ./posse …` for an alternate project. Keep the checkout and its hidden files private. Reserve loopback ports 4319 and 55444. Startup, `doctor` and `login` check a fresh challenge against the selected controller before trusting the loopback route. If a different workspace answers, stop and check your project selection and port mappings. Do not copy a login code into an unverified page.

```sh
./posse up
./posse doctor
./posse login
```

The first build needs internet access and may take several minutes to compile the CPU inference runtime. It downloads the pinned 491 MB Qwen 2.5 0.5B model, verifies its SHA-256 digest and installs Codex. The health check queries the authenticated bot roster. Check that Codex and the local models appear. The first successful start records the local controller image ID. Later starts reuse it. Keep that image, the PostgreSQL 17 image, `.lab/compose/password`, the model and both named volumes. Do not prune pinned images or delete volumes. The shortcut in `.lab/linux/open.html` opens the pairing page. Earlier versions wrote permanent owner access into that file. A successful start replaces the shortcut, but old copies can still grant access. Keep those copies private.

Open [the workspace](http://127.0.0.1:4319) on that machine or forward the port using SSH below. Paste the owner code into **Pairing code** and click **Pair**. The code grants full owner access, expires after five minutes and works once. A new code invalidates the previous unused one. The browser tab receives a separate 24-hour session. Sign out in Settings or run `./posse revoke` to revoke all browser owner sessions and the unused code. This does not revoke paired devices, stop accepted work or rotate the underlying owner key or invalidate older permanent launchers. Pair additional devices separately.

Ask the Chief of Staff to summarize a test note, reload the tab and check the reply. Ask for a weekday briefing and verify the time before confirming. The server keeps running after you close the browser. Use `./posse status` to inspect the selected image, `./posse down` to stop without deleting data and `./posse up` to return. For an initial offline start with preloaded images and model use `PAI_OFFLINE=1 ./posse up`. This prevents installation downloads. Use network controls to restrict runtime egress.

### Models and engines

For a larger local choice, run `sh deploy/model.sh large` and then `./posse doctor`. Refresh the browser and select the 1.5B model in bot settings or use automatic routing. The second download is about 1.12 GB. Both models run on CPU and can make basic factual mistakes. Verify high-impact answers. For a fresh install with both models use `POSSE_MODEL=large ./posse up`.

Bots run on Codex and the app only asks for a model. Hermes, Claude Code, Gemini CLI and OpenCode are optional. They keep bots made with an earlier version on their original engine and do not change what a new bot can do. Building them needs Git access to GitHub for the pinned Hermes source. Review their licenses and use `POSSE_ENGINES=all ./posse up` on first install or `POSSE_ENGINES=all ./posse update` for an existing workspace. By default, `./posse update` checks the running controller and keeps its engine set. A standard workspace from an earlier version drops Hermes on its next update. Its Hermes bots move to Codex with their chats, waiting messages and model connection. Their integrations turn off until you enable them again. Use `POSSE_ENGINES=core ./posse update` to return to Codex alone. If only some optional commands are installed, choose `all` or `core` explicitly. An approved image applied through the maintenance timer always uses the engines built into that image. Installed binaries do not establish provider authorization. Browser-based Codex subscription login remains Mac-specific. Linux supports local inference and configured API keys. Cloud tools, remote MCP, paid models and push can transmit data outside this machine.

### Optional computer

On a **dedicated Debian systemd host** only, first start the server, review the installer, then run:

```sh
sudo sh deploy/screens.sh
./posse up
./posse doctor
```

The installer creates local pai-* accounts, a shared file group, Chromium profiles, X11 tools and a systemd socket. It copies Playwright from the running image. Repeat after changing the computer runtime or Playwright. Standard rootful Docker with the image's UID 1000 mapping is required. The controller receives a private Unix socket, never the Docker socket. Open **Activity → Open computer**, take control and hand it back. The root helper selects an allowed account and drops privileges before starting the display. Browser state lives under the host accounts. Shared displays share sessions. Different displays help avoid input collisions. All accounts still share a host, kernel, controller and exchange directory. Use separate VMs for separate trust boundaries.

To detach, stop the workspace, remove only the marker `.lab/linux/screens`, disable the socket with `sudo systemctl disable --now posse-screen.socket` and start again. This retains accounts, profiles, installed packages and files. Secure them separately. Browser profiles can contain live login cookies.

## Another trusted device

For the Mac setup option **Another computer or server**, follow [the private HTTPS guide](../deploy/remote-setup.md). This opens the whole Linux workspace in a separate browser tab.

For mobile file approvals and optional push, use the [private companion proxy](mobile.md#private-phone-access). For a separate viewer target, see [second Linux screen](milestones-23-25.md#second-linux-screen).

Use an existing private SSH connection. Verify the server host key. On the second device keep this tunnel open. Replace the login and host with your own.

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:4319:127.0.0.1:4319 user@server
```

Open [the local connection](http://127.0.0.1:4319/) in a fresh browser tab, or use the Windows companion. For a Mac embedded controller use port 4317 on both sides in a browser. Do not enter a code if the tunnel failed. On the owner device open the chosen bot’s **Bot settings → Paired devices → Create pairing code**. Enter the code in the second browser. A new code replaces the prior unused invitation. Codes expire in five minutes. Sessions are stored in that browser tab and expire in 30 days. **Leave this chat** forgets the local token. **Revoke device** on the owner removes server access. Revocation does not erase previously displayed text or interrupt accepted messages. Treat anyone with chat access as trusted with the bot’s context. An SSH login with full access to the server is a separate, much broader permission.

## Encrypted backups and updates

Use an age recipient file created from an identity you keep separately. On a trusted recovery computer run `age-keygen -o recovery.agekey` and `age-keygen -y recovery.agekey > recipients.txt`. Only the public recipients file is needed on the server for export. Use paths outside the checkout. Finish active work first.

```sh
./posse export /private/snapshots/workspace.age /private/recipients.txt
./posse status
```

Export checks the recipient file and opens a temporary output file before stopping the controller. It refuses to overwrite an existing archive. Both `./posse backup` and `./posse export` wait for the local workspace and database to respond after restart. If the snapshot completes but restart fails, the commands return exit code 75. Export still encrypts and saves the snapshot in this case. Check for the “Encrypted snapshot saved” message and the new file before relying on it. Run `./posse status`, then `./posse up` and `./posse doctor` to recover service. Copy the encrypted archive off-host. Plaintext staging uses /dev/shm by default. Allow space for both the snapshot and its tar archive, or set POSSE_TMPDIR to a private directory on encrypted storage. Keep the private key off the server except during trusted recovery. Use only your own trusted backups. Encryption to a public recipient alone does not establish who created the archive.

For recovery, prepare the original controller image, PostgreSQL and the model. New exports include the running controller's full image ID. They exclude the image itself. Keep the matching image available on a trusted host if you need exact recovery. Before moving a workspace, run `./posse status` and compare the selected ID with the running container image. For a pinned installation, you can transfer the verified image over SSH without keeping another local application archive. From the source host, substitute the complete ID and your trusted destination. Both operators need Docker access. Verify the destination ID after transfer.

```sh
image='sha256:…'
docker image save "$image" | ssh user@new-host docker image load
ssh user@new-host docker image inspect --format '{{.Id}}' "$image"
```

Use a destination with the same CPU architecture for that transfer. A fresh build can have a different image ID even from identical source. See [replacement controllers](#replacement-controllers) before importing a backup on a different host. On a replacement host you can also preload the `postgres:17-alpine` and `personal-ai:dev` images and run `sh deploy/model.sh small` in a fresh checkout. Import creates a database password if absent on a fresh target. It never replaces a missing password for an existing target database. Keep PAI_PROJECT set for every subsequent command for the recovered workspace. On a different machine reconfigure optional computers separately.

```sh
./posse down
export PAI_PROJECT=posse-restored
./posse import /private/snapshots/workspace.age /private/recovery.agekey
PAI_OFFLINE=1 ./posse up
./posse doctor
./posse login
```

Check a known conversation and Library file. Reauthorize devices and integrations, review schedules and check browser profiles separately. See snapshot exclusions below. To update, first take an encrypted export, review and check out the desired source version, then run `./posse update`. The update builds locally, stages an image ID and attempts an idle installation. Check `./posse status` for a pending image. See the maintenance procedure below for busy work and recovery. Update snapshots are plaintext. Keep them on protected storage and retire them after testing recovery.

## Low-level plaintext snapshots

Finish or cancel outstanding work. Use a private, encrypted disk and a new snapshot directory. From the project root run the following, choosing your own path.

```sh
sh deploy/recovery.sh backup /private/snapshots/before-update
sh deploy/linux.sh down
```

Restoring a snapshot pauses active team plans. Review them in the coordinator’s Activity panel before resuming. Backup stops the controller and leaves it stopped. If pending work prevents backup, restart, resolve it and choose a new directory. Keep the previous source and images. Install the new source without overwriting the private .lab directory. Use the staged upgrade procedure below. Check both bots, one known reply, Library and upcoming times. Application migrations run transactionally on startup. PostgreSQL major upgrades and embedded Mac database migration are outside this procedure. Never run two controllers against the same database.

The snapshot includes the PostgreSQL public schema, private and group chats, group roles, task pins and read state, tool queries and receipts, notes, bot settings including memory, usage records, routine history and Library directories, including edited files there. Treat it as sensitive plaintext. It excludes device rows, owner key, database password, pg-boss state, engine homes, models, Linux desktop profiles, external accounts and provider tokens. Checksums detect corruption. Only restore trusted snapshots since database dumps may execute SQL.

## Restore or roll back

Stop the old project first to release the ports. Retain its volumes. Use the source and compatible image for the snapshot. On a replacement host first prepare the images, password and model with a clean install, then stop that installation. Select an unused project name and keep it exported for all future starts, stops and backups of that workspace.

```sh
export PAI_PROJECT=personal-ai-recovered
sh deploy/recovery.sh restore /private/snapshots/before-update
PAI_OFFLINE=1 sh deploy/linux.sh
```

Restore refuses existing containers, volumes and existing release state. New snapshots include a checksummed `controller-image` file. Restore selects that exact local image even when a newer build is tagged `personal-ai:dev`. Legacy snapshots without that file and with the original two-entry checksum manifest still use the local development tag by default and print a warning. Verify its image ID before restoring. If interrupted after database preparation begins, `.lab/linux/<project>/restoring` blocks startup so partially imported data cannot be served through the launcher. Inspect the failure, use `./posse down` for that project and retry in another empty project. Never clear the marker to force startup. Use the launcher for all lifecycle operations because raw Compose commands bypass its checks. Open the newly generated launcher. Check that the expected history and files are present. Native sessions restart with application history. Restored bots use local inference. The snapshot excludes the encrypted key vault and Codex accounts. Reconnect separately after reviewing memory and history. Re-pair trusted devices, recreate incoming sources with new forwarding keys and review file permissions, integrations and routines before enabling them again. Change past times to future dates. If an upgrade fails, return to the saved source and matching images, then restore the pre-upgrade snapshot to a fresh project. Keep the failed volumes for diagnosis.

### Replacement controllers

If the original image is unavailable, restore stops before it creates volumes. Prefer loading the trusted original image. For a deliberate migration to another architecture or a compatible rebuild, review the target source, migrations, installed engines and image provenance. Check the full local ID with `docker image inspect --format '{{.Id}}' personal-ai:dev`. After preparing a fresh project as above, supply the reviewed ID for **one** import or restore command. Replace the placeholder with the complete value.

```sh
POSSE_RESTORE_IMAGE='sha256:…' ./posse import /private/snapshots/workspace.age /private/recovery.agekey
```

The same setting works with `./posse restore` for plaintext snapshots. Tags and short IDs are refused. This selection does not verify schema compatibility. Keep the original data until you have tested the replacement. Rollback always requires the original controller and refuses a replacement setting.

### Roll back a controller update

For a trusted **update snapshot** containing `previous-image`, use the rollback command instead of a normal restore. It selects the exact installed image recorded before migration, even when the development tag has moved. The updater does not automatically downgrade a migrated database. Keep the matching source and Compose configuration, the image, the original project and a separate protected backup until you have validated recovery. Only the data present when the snapshot was taken can be restored. An update snapshot is plaintext and its checksums do not prove who created it.

Use a launcher that understands the snapshot format. Older launchers expecting only two checksums cannot read new snapshots. Keep the matching controller image and compatible Compose configuration. Select the failed project before the first command. Substitute an unused project name and the actual absolute snapshot path. This stops the failed project and preserves its volumes.

```sh
./posse down
export PAI_PROJECT=posse-rollback
./posse rollback /private/snapshots/backup-YYYYMMDDTHHMMSSZ
./posse up
./posse doctor
./posse login
```

If the previous image is unavailable, load the trusted original image first. The command refuses to substitute another version. Verify a known conversation, Library file, permissions and schedule state before reconnecting services. If you have only an encrypted export, use the import procedure above after preparing the compatible image.

## Reproduce the checks

Use the [installer checks](release-operations.md#linux-installer-and-controller-inventory) to exercise download recovery and inventory a local image. See the [Debian source install](beta-1.md#debian-source-install-and-update) for results from a clean VM.

On a disposable prepared Linux host with both ports free, run `sh lab/offline.sh`. It creates unique temporary Compose projects, installs migrations 001 through 009 with a fixture, starts the current controller through migration 040, tests both engines and a dependent team plan without an external route, backs up, restores and removes only those projects. The x64 variant `sh lab/offline.sh x64` requires binfmt/QEMU on ARM and a local AMD64 Node 22 image tagged node:trial-x64. It exercises the controller using Node’s TypeScript transform, an ARM database and a deliberately absent engine. The full browser exercise is `npm run check-stack` with Playwright Chromium installed.

## Milestone 19 · Planned maintenance and remote access

The Linux controller and PostgreSQL use Compose restart policies. Keep the host, Docker daemon and private network running. For a trusted remote machine with a verified host key, run `sh deploy/connect.sh user@server`. Keep that terminal open and use the pairing flow above. The helper forwards only the loopback workspace port. It exits on a forwarding failure and never transfers the owner launcher. A tunnel disconnect does not cancel accepted tasks.

### Update an existing Linux workspace

This procedure updates a controller image within a compatible Compose installation. Keep a separate copy of the previous release, including its compose file and image. Use the same project name throughout. These commands assume the default project and the prepared source tree.

1. Review the release, dependencies, migrations, disk space and provenance. Build it locally from the approved checkout with `docker build -t personal-ai:candidate .` or load a previously verified image. Verify its full ID with `docker image inspect --format '{{.Id}}' personal-ai:candidate`. A local image ID identifies content. It does not authenticate the publisher.
2. Run `sh deploy/maintain.sh stage sha256:…` with that exact ID. Check `sh deploy/maintain.sh status`. Staging neither fetches a release nor interrupts the workspace.
3. Run `sh deploy/maintain.sh apply` during an idle window. Startup, shutdown, backup, restore and update share a per-project maintenance lock. Restaging the running image consumes the pending request without restarting or taking another snapshot. The updater defers busy work, makes a private snapshot, records the previous image, pins the next image and waits for the launcher and matching container image. No pending image means no work. Preserve the plaintext recovery snapshot under `.lab/linux/<project>/backup-*` securely off the host. Storage is not pruned automatically.
4. For scheduled application of **already approved** images, the optional user units in `deploy/personal-ai-update.service` and `deploy/personal-ai-update.timer` expect a checkout in `~/personal-ai`. Adjust the working directory and project environment to match the installation. Copy both files into `~/.config/systemd/user/`, then run `systemctl --user daemon-reload` and `systemctl --user enable --now personal-ai-update.timer` on a systemd host. The 04:00 local window needs a running user manager with Docker access. Verify using `systemctl --user list-timers`. Disable with `systemctl --user disable --now personal-ai-update.timer`. No timer was installed on the development machine.
5. If startup fails after migration, leave the failed controller stopped. Preserve the database and logs. Stop the old project to release the ports. Follow [Roll back a controller update](#roll-back-a-controller-update) from a compatible checkout. Recheck the owner, two chats, routines and grants. Restoring resets automatic delegation to off. Shared knowledge remains in the backup.

The disposable installation test uses an offline, differently labelled controller image. It checks refusal of an invalid ID, image replacement, snapshot creation, owner retention and repeated application. It does not establish unattended reliability across incompatible engine or database upgrades.

## Desktop upgrade and rollback

The Mac candidate uses the existing local workspace on an ordinary launch. Quit the old tray app first. A second launcher can attach to the existing controller and display its older interface. On the first eligible upgrade the supervisor copies the stopped embedded PostgreSQL cluster to `before-desktop-040/postgres` inside the app data directory. It refuses to copy a running cluster or follow a symbolic link. Keep this folder private. It contains chat, memory and original documents. This is a local rollback point on the same disk. It neither encrypts the data separately nor backs up browser profiles, filesystem outputs or sign-ins.

Before rollback, quit all controllers and verify PostgreSQL has stopped. Preserve the current entire workspace separately on encrypted storage. Restore the cold database into a separate private copy of that workspace with directory mode 0700, with its matching PostgreSQL password, runtime and previous controller. Verify schema version, roster, history, file references and disabled automation with network access blocked before switching. Check external receipts separately. Rolling back a database cannot retract a completed send. Never point two controllers at these copies concurrently. A rollback omits work since the snapshot. Test this procedure on synthetic data with `node lab/upgrade.mjs`.

The Compose logical restore path clears pairing and pending schedule proposals, blocks queued follow-ups, discards staged uploads and disables schedules, connectors and automatic delegation. Reconnect accounts and review pending actions individually. Keep the old host offline until reconciliation is complete. A browser profile needs a separate retention decision. Restoring a bot must never give its login to another one.

### Private migration drill

Start with two disposable Compose projects on a private host. Use separate database and workspace volumes. Run `sh lab/offline.sh` with prebuilt local images and the offline model available. The drill upgrades an older fixture, pairs a client, runs a local task and restores into the second project. Check that the library, authored replies, team summaries and room destinations survived. Verify that old pairing codes, client keys, calendar feeds and incoming addresses no longer work. Check that a corrupt archive and a nonempty target are both refused. Keep the original controller stopped during a real cutover.

Issue a new invitation over the private tunnel. Reconnect each needed account and check which bot owns its files before enabling routines. Review the old device’s pending draft separately. Queued client messages do not migrate with the host. A browser tab keeps one pending message in session storage. The Expo client uses its secure store. After a lost response check the existing chat before resending from another device. Revoke a lost device from the owner’s settings. A logical restore changes the workspace ID and invalidates old authorizations. It does not erase local data on a disconnected device.
