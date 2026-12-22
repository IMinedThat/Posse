# Build Posse on Apple Silicon

## Prepare the build environment

The bundle targets macOS 15 or later on Apple Silicon. The current hardware check used macOS 27.0.1. A launch on macOS 15 still needs verification. Build with Xcode Command Line Tools, Node 22.23.4, npm 10.9.9, Rust 1.100.1, uv 0.14.0 and Python 3.12.16. Use a standalone Codex CLI 0.179.0 on PATH for development outside the bundle. The current packager can fetch its own pinned native Codex binary. Earlier versions through private beta 4 require the standalone binary on PATH. The optional CLI checks used Claude Code 2.1.353 on PATH, Gemini CLI 0.74.1 and OpenCode 1.19.6. Source, lockfiles, release scripts and original artwork belong in Git. Models, engines, build tools and sign-ins stay outside it.

Run these preparation commands only in a fresh checkout or extracted source archive. They install software and download several gigabytes. The MLX wheel list targets Apple Silicon. The engine lockfile is separate from the web app. Never sync an existing personal environment against an old lockfile. The model helper downloads pinned public revisions without an account token.

```sh
npm ci
npx playwright install chromium --only-shell
mkdir -p .lab/engines
cp deploy/mac/engines/package*.json .lab/engines/
npm ci --prefix .lab/engines
bash deploy/mac/prepare-python.sh
.lab/model/bin/python deploy/mac/models.py
npm test
npm run package:mac
```

The current packaging command promotes a successful candidate to `build/current/Posse.app`. A failed smoke check cleans its own staging directory. A successful replacement retires the previous managed output. The packaging script refuses an unrecognized destination, an interrupted replacement or an active managed app. Personal installations and legacy build directories are separate. If the machine lost power mid-replacement, inspect `build/.replacing` before rebuilding. `node lab/retention.mjs` tests the policy using temporary mock bundles.

## Existing development environments

The script prepares MLX in `.lab/model` and refuses to replace it. To keep an older development environment, use `bash deploy/mac/prepare-python.sh --separate`. The packager automatically prefers `.lab/mac-python/model` when present. Run `.lab/mac-python/model/bin/python deploy/mac/models.py` for model downloads in that configuration.

The app does not need Hermes. To keep bots made with an earlier version on it, run `sh deploy/hermes.sh` from the matching source with Git and uv on PATH. It downloads the pinned Git revision, CPython 3.14.11 and the frozen ACP and MCP dependencies into a dedicated environment under `~/.local/share/anybot/engines`. Rerunning verifies the existing install. Keep it and uv's Python installation available. Copying the app alone to a new Mac does not install Hermes. The installer leaves your personal Hermes CLI untouched.

Each MLX requirement includes the SHA-256 of the selected wheel. The installer uses binary wheels only and checks the dependency graph. When refreshing MLX, select the macOS 15 arm64 variants of both mlx and mlx-metal. The same package versions also have wheels targeting newer systems. Verify the wheel digests, package notices and binary deployment targets again before distributing a new build.
