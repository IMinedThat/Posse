#!/bin/bash
# Called only by an opted-in owner or a configured user LaunchAgent.
set -euo pipefail
umask 077
app="${1:-/Applications/Posse.app}"
res="$app/Contents/Resources"
build=$(/usr/libexec/PlistBuddy -c 'Print CFBundleVersion' "$app/Contents/Info.plist")
key="$res/updates/publisher.pem"
feed="$res/updates/feed"
[[ -s "$key" && -s "$feed" ]] || { echo "No verified update channel in this build." >&2; exit 1; }
unset NODE_OPTIONS NODE_PATH
exec "$res/bin/node" "$res/updates/update.mjs" "$(cat "$feed")" "$key" "$build" "$HOME/Library/Caches/Posse/Updates"
