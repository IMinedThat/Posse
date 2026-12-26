#!/bin/bash
# Local Apple Silicon build. Never copy a workspace into the app.
# Bots answer with ChatGPT or Claude, so no model, Python or other engine is included.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -m)" == arm64 ]]
[[ ! -L build ]] || { echo 'Refusing a linked build directory' >&2; exit 1; }
mkdir -p build
if [[ -x .lab/cargo/bin/cargo ]]; then
  export CARGO_HOME="$PWD/.lab/cargo" RUSTUP_HOME="$PWD/.lab/rustup" PATH="$PWD/.lab/cargo/bin:$PATH"
fi
# Tauri embeds CARGO_MANIFEST_DIR as a string even with compiler path remapping.
(
  native=$(mktemp -d /tmp/posse-native.XXXXXXXX)
  trap 'rm -rf -- "$native"' EXIT
  cp -R src-tauri/{Cargo.toml,Cargo.lock,Info.plist,build.rs,src,tauri.conf.json,capabilities,icons} "$native/"
  CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$HOME=/build" cargo build --release --locked --target-dir "$PWD/src-tauri/target" --manifest-path "$native/Cargo.toml"
)
npm run build
work=$(mktemp -d "$PWD/build/stage-XXXXXX")
trap 'if [[ -d "$work" ]]; then rm -rf -- "$work"; fi' EXIT
app="$work/Posse.app"
res="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$res"/{bin,lab,third-party}
mkdir -p "$res/updates"
if [[ -n "${POSSE_FEED:-}" || -n "${POSSE_PUBLISHER_KEY:-}" ]]; then
  [[ "${POSSE_FEED:-}" =~ ^https://[a-zA-Z0-9.-]+/([a-zA-Z0-9._-]+/)*$ ]]
  node --input-type=module - "$POSSE_PUBLISHER_KEY" "$res/updates/publisher.pem" <<'JS'
import {readFileSync,writeFileSync} from "node:fs";
import {createPublicKey} from "node:crypto";
const pem=readFileSync(process.argv[2],"utf8");
if(!pem.startsWith("-----BEGIN PUBLIC KEY-----")) throw Error("Provide a public key only");
const key=createPublicKey(pem);
if(key.asymmetricKeyType!=="ed25519") throw Error("Expected Ed25519");
writeFileSync(process.argv[3],key.export({type:"spki",format:"pem"}));
JS
  printf '%s\n' "$POSSE_FEED" > "$res/updates/feed"
fi
sh deploy/providers.sh
mkdir -p "$res/.lab/providers"
cp .lab/providers/{mcp-grafana,LICENSE} "$res/.lab/providers/"
cp src-tauri/icons/icon.icns "$res/Posse.icns"
swiftc -target arm64-apple-macosx15.0 controller/extract.swift -o "$res/bin/extract"
swiftc -O -target arm64-apple-macosx15.0 -parse-as-library controller/transcribe.swift -o "$res/bin/transcribe"
swiftc -O -target arm64-apple-macosx15.0 controller/speak.swift -o "$res/bin/speak"
cp src-tauri/target/release/personal-ai "$app/Contents/MacOS/"
cp -R controller dist package.json "$res/"
cp public/third-party/bloub.txt "$res/third-party/"
mkdir -p "$res/computers"
cp computers/{screen.py,browser.cjs} "$res/computers/"
cp lab/{adapter,connectors,protocol,contracts}.ts "$res/lab/"
# Stage the locked controller graph only. Web dependencies are already bundled by Vite.
node deploy/mac/npm-notices.mjs --copy "$res"
python3 -I deploy/mac/tools.py --stage "$res"
node deploy/mac/npm-notices.mjs --stage "$res"
node deploy/mac/rust-notices.mjs --stage "$res"
build=${POSSE_BUILD_NUMBER:-1}
version=$(node -p 'JSON.parse(require("fs").readFileSync("src-tauri/tauri.conf.json","utf8")).version')
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[a-z]+\.[0-9]+)?$ ]] || exit 2
[[ "$build" =~ ^[1-9][0-9]{0,8}$ ]] || exit 2
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>launcher</string>
<key>CFBundleIdentifier</key><string>local.personalai.desktop</string>
<key>CFBundleName</key><string>Posse</string>
<key>CFBundleDisplayName</key><string>Posse</string>
<key>CFBundleIconFile</key><string>Posse.icns</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$version</string>
<key>CFBundleVersion</key><string>$build</string>
<key>LSMinimumSystemVersion</key><string>15.0</string>
<key>NSMicrophoneUsageDescription</key><string>Posse listens while you are on a voice call or typing by voice. Speech becomes text on this Mac.</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
swiftc -target arm64-apple-macosx15.0 -O deploy/mac/Launcher.swift -o "$app/Contents/MacOS/launcher"
python3 -I deploy/release/privacy.py "$app"
python3 -I lab/mac-native.py "$app"
# Without this seal, a downloaded copy is called damaged and can't be opened at
# all. It is not an Apple signature: people still allow Posse once themselves.
codesign --force --sign - --identifier local.personalai.desktop "$app"
codesign --verify --strict "$app"
"$app/Contents/MacOS/launcher" --check
codesign --verify --strict "$app"
node deploy/mac/promote.mjs "$work"
