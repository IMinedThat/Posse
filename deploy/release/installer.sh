#!/bin/bash
# Package only a signed, notarized Mac build. Publication is a separate decision.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
app=${1:-build/current/Posse.app}
identity=${2:?Supply the Developer ID Installer identity label}
[[ "$identity" == "Developer ID Installer: "* ]] || exit 2
node deploy/release/channel.mjs "$app"
node deploy/mac/rust-notices.mjs --verify "$app/Contents/Resources"
node deploy/mac/npm-notices.mjs --verify "$app/Contents/Resources"
# Current bundles omit local inference. Even a partial legacy runtime must pass both checks.
res="$app/Contents/Resources"
for path in "$res"/{models,python,.lab/model,.lab/env}; do
  if [[ -e "$path" || -L "$path" ]]; then
    python3 -I deploy/mac/models.py --verify "$res"
    python3 -I deploy/mac/python-notices.py --signed "$res"
    break
  fi
done
python3 -I deploy/mac/tools.py --signed "$app/Contents/Resources"
python3 -I deploy/release/privacy.py "$app"
python3 -I lab/mac-native.py --check "$app"
codesign --verify --strict --deep "$app"
codesign -dv --verbose=4 "$app" 2>&1 | grep -q '^Authority=Developer ID Application:'
xcrun stapler validate "$app"
spctl --assess --type execute "$app"
build=$(/usr/libexec/PlistBuddy -c 'Print CFBundleVersion' "$app/Contents/Info.plist")
[[ "$build" =~ ^[1-9][0-9]*$ ]] || exit 2
mkdir -p build/release
pkg="build/release/Posse-$build.pkg"
[[ ! -e "$pkg" ]] || { echo "Installer exists." >&2; exit 1; }
productbuild --sign "$identity" --component "$app" /Applications "$pkg"
pkgutil --check-signature "$pkg"
echo "Local installer built. Notarize and staple the installer before distributing it."
