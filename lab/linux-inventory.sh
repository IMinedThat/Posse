#!/bin/sh
# Inspect a trusted, already installed controller without mounting a workspace.
set -eu
cd "$(dirname "$0")/.."
umask 077
project=${PAI_PROJECT:-personal-ai-linux}
. deploy/pin.sh
image=${1:-$PAI_IMAGE}
id=$(docker image inspect --format '{{.Id}}' "$image")
verify_image "$id" || exit 1
arch=$(docker image inspect --format '{{.Architecture}}' "$id")
case "$arch" in arm64|amd64) ;; *) echo "Unexpected architecture" >&2; exit 1;; esac
mkdir -p build/inventory
out="build/inventory/linux-$arch.json"
tmp=$(mktemp "$out.XXXXXX")
trap 'rm -f -- "$tmp"' EXIT
docker run --rm --pull never --network none --read-only --user node --cap-drop ALL \
  --security-opt no-new-privileges:true --entrypoint /app/.lab/env/bin/python \
  -i "$id" -I -B - "$id" "$arch" < lab/linux-inventory.py > "$tmp"
test -s "$tmp"
mv "$tmp" "$out"
echo "Controller inventory $out"
