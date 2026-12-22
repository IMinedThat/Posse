#!/bin/sh
# Make a development Posse.app that opens this checkout. Run after building.
set -eu
cd "$(dirname "$0")/.."
app=${1:-$HOME/Applications/Posse.app}
binary=src-tauri/target/debug/personal-ai
[ -x "$binary" ] || { echo "Build the desktop window first." >&2; exit 1; }
if [ -e "$app" ] && [ ! -f "$app/Contents/Resources/project" ]; then
  echo "Another app is already at $app" >&2
  exit 1
fi
mkdir -p "$(dirname "$app")"
work=$(mktemp -d "$(dirname "$app")/.posse-XXXXXX")
trap 'rm -rf -- "$work"' EXIT
new="$work/Posse.app"
mkdir -p "$new/Contents/MacOS" "$new/Contents/Resources"
cp "$binary" "$new/Contents/MacOS/personal-ai"
cp src-tauri/icons/icon.icns "$new/Contents/Resources/Posse.icns"
printf '%s' "$PWD" > "$new/Contents/Resources/project"
# macOS keeps the window's saved drafts and appearance under this identifier.
cat > "$new/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>launcher</string>
<key>CFBundleIdentifier</key><string>personal-ai</string>
<key>CFBundleName</key><string>Posse</string>
<key>CFBundleDisplayName</key><string>Posse</string>
<key>CFBundleIconFile</key><string>Posse.icns</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
swiftc -O deploy/mac/Launcher.swift -o "$new/Contents/MacOS/launcher"
codesign --force --deep --sign - "$new"
if [ -e "$app" ]; then mv "$app" "$work/previous"; fi
mv "$new" "$app"
echo "Ready at $app"
