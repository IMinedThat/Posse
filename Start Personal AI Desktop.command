#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
if [[ -x .lab/cargo/bin/cargo ]]; then
  export CARGO_HOME="$PWD/.lab/cargo" RUSTUP_HOME="$PWD/.lab/rustup" PATH="$PWD/.lab/cargo/bin:$PATH"
fi
if [[ "${1:-}" = "--built" && -x src-tauri/target/debug/personal-ai && -f dist/index.html ]]; then
  exec node controller/desktop.mjs
fi
cargo build --locked --manifest-path src-tauri/Cargo.toml
sh controller/install-launcher.sh src-tauri/target/debug/Posse.app
npm run desktop
