#!/bin/bash
# Turn the packaged app into the file people download. Nothing is uploaded.
set -euo pipefail
cd "$(dirname "$0")/../.."
app=${1:-build/current/Posse.app}
[[ -d "$app" && ! -L "$app" ]] || { echo 'Run npm run package:mac first.' >&2; exit 1; }
codesign --verify --strict "$app"
out=build/download
mkdir -p "$out"
work=$(mktemp -d "$PWD/build/disk-XXXXXX")
trap 'if [[ -d "$work" ]]; then rm -rf -- "$work"; fi' EXIT
mkdir "$work/Posse"
ditto "$app" "$work/Posse/Posse.app"
ln -s /Applications "$work/Posse/Applications"
rm -f "$out/Posse.dmg" "$out/Posse.dmg.sha256"
hdiutil create -quiet -volname Posse -srcfolder "$work/Posse" -fs APFS -format ULMO "$out/Posse.dmg"
(cd "$out" && shasum -a 256 Posse.dmg > Posse.dmg.sha256)
size=$(stat -f %z "$out/Posse.dmg")
# GitHub refuses a release file of 2 GB or more.
[[ "$size" -lt 2000000000 ]] || { echo 'Too large for a GitHub release' >&2; exit 1; }
echo "$out/Posse.dmg, $((size / 1000000)) MB"
