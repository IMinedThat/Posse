#!/bin/sh
# Pinned Mac development dependencies. The Grafana application is test-only.
set -eu
cd "$(dirname "$0")/.."
test "$(uname -sm)" = "Darwin arm64"
mkdir -p .lab/providers
cd .lab/providers
fetch_archive() {
  if [ -f "$1" ]; then
    echo "$3  $1" | shasum -a256 -c -
    return
  fi
  (
    part=$(mktemp "$1.part.XXXXXXXX")
    trap 'rm -f -- "$part"' EXIT
    curl -q -fsSL --proto '=https' --retry 3 --retry-all-errors --connect-timeout 20 \
      --speed-limit 1024 --speed-time 90 "$2" -o "$part"
    echo "$3  $part" | shasum -a256 -c -
    mv "$part" "$1"
  )
}
fetch_archive server.tgz https://github.com/grafana/mcp-grafana/releases/download/v2.10.0/mcp-grafana_Darwin_arm64.tar.gz 5833a6b68b73edb1b3ce0ef6dc40c0507f160d56547458e025abd6931373d12d
tar xzf server.tgz mcp-grafana LICENSE
if [ "${1:-}" = "--tests" ]; then
  fetch_archive grafana.tgz https://dl.grafana.com/oss/release/grafana-13.4.0.darwin-arm64.tar.gz 254f19bbc0fd3ec8a6b120ae5e5225d3f553b73e3741f1effe825e7b0d6afcf5
  mkdir -p grafana
  tar xzf grafana.tgz --strip-components=1 -C grafana
fi
