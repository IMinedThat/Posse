#!/bin/bash
# Private, local Apple Silicon development build. Never copy a workspace into the app.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$(uname -m)" == arm64 ]]
python_root=.lab
if [[ -d .lab/mac-python/model ]]; then python_root=.lab/mac-python; fi
if ! grep -q '^Tag: py3-none-macosx_15_0_arm64$' "$python_root"/model/lib/python3.12/site-packages/mlx_metal-*.dist-info/WHEEL; then
  echo "Prepare the macOS 15 Python wheels first. See docs/build-mac.md." >&2
  exit 1
fi
[[ ! -L build ]] || { echo 'Refusing a linked build directory' >&2; exit 1; }
mkdir -p build
if [[ -x .lab/cargo/bin/cargo ]]; then
  export CARGO_HOME="$PWD/.lab/cargo" RUSTUP_HOME="$PWD/.lab/rustup" PATH="$PWD/.lab/cargo/bin:$PATH"
fi
# Tauri embeds CARGO_MANIFEST_DIR as a string even with compiler path remapping.
(
  native=$(mktemp -d /tmp/posse-native.XXXXXXXX)
  trap 'rm -rf -- "$native"' EXIT
  cp -R src-tauri/{Cargo.toml,Cargo.lock,build.rs,src,tauri.conf.json,capabilities,icons} "$native/"
  CARGO_ENCODED_RUSTFLAGS="--remap-path-prefix=$HOME=/build" cargo build --release --locked --target-dir "$PWD/src-tauri/target" --manifest-path "$native/Cargo.toml"
)
npm run build
work=$(mktemp -d "$PWD/build/stage-XXXXXX")
trap 'if [[ -d "$work" ]]; then rm -rf -- "$work"; fi' EXIT
app="$work/Posse.app"
res="$app/Contents/Resources"
mkdir -p "$app/Contents/MacOS" "$res"/{bin,lab,models}
mkdir -p "$res/updates"
cp deploy/release/{update.mjs,check-update.sh} "$res/updates/"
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
if [[ -d .lab/engines/node_modules ]]; then
  mkdir -p "$res/.lab/engines"
  cp -R .lab/engines/node_modules "$res/.lab/engines/"
  modules="$res/.lab/engines/node_modules"
  # npm installs two hard links. cp -R expands them to separate 182 MB files.
  cmp "$modules/opencode-ai/bin/opencode.exe" "$modules/opencode-darwin-arm64/bin/opencode"
  rm "$modules/opencode-ai/bin/opencode.exe"
  ln -s ../../opencode-darwin-arm64/bin/opencode "$modules/opencode-ai/bin/opencode.exe"
  # Keep the native fallback even if the package's install hook was skipped.
  for target in "$modules"/@github/keytar/prebuilds/*; do
    [[ "${target##*/}" = darwin-arm64 ]] || rm -rf -- "$target"
  done
  pty="$modules/node-pty/build"
  if [[ -d "$pty" ]]; then
    rm -f "$pty"/*.mk "$pty"/Makefile "$pty"/config.gypi
    for native in "$pty/Release/pty.node" "$pty/Release/spawn-helper"; do
      strip -S "$native"
      codesign --force --sign - "$native"
    done
  fi
fi
cp .lab/providers/{mcp-grafana,LICENSE} "$res/.lab/providers/"
cp src-tauri/icons/icon.icns "$res/Posse.icns"
swiftc -target arm64-apple-macosx15.0 controller/extract.swift -o "$res/bin/extract"
cp src-tauri/target/release/personal-ai "$app/Contents/MacOS/"
cp -R controller dist package.json "$res/"
mkdir -p "$res/computers"
cp computers/{screen.py,browser.cjs} "$res/computers/"
cp lab/{adapter,connectors,protocol,contracts}.ts "$res/lab/"
# Stage the locked controller graph only. Web dependencies are already bundled by Vite.
node deploy/mac/npm-notices.mjs --copy "$res"
pyhome=$("$python_root/model/bin/python" -c 'import sys,os;print(os.path.realpath(sys.base_prefix))')
cp -R "$pyhome" "$res/python"
# distlib includes six Windows script launchers in the base Python install.
rm -f "$res/python/lib/python3.12/site-packages/pip/_vendor/distlib/"{t,w}{32,64,64-arm}.exe
target="$res/.lab/model"
mkdir -p "$target/bin"
cp -R "$python_root/model/lib/python3.12/site-packages" "$target/"
cat > "$target/bin/python" <<'PY'
#!/bin/sh
set -eu
base=$(cd "$(dirname "$0")/.." && pwd)
export PYTHONPATH="$base/site-packages" PYTHONDONTWRITEBYTECODE=1
exec "$base/../../python/bin/python3.12" -B -s "$@"
PY
chmod +x "$target/bin/python"
# Only modify the disposable stage. Compiled Python caches retain source paths.
find "$res/python" "$res/.lab/model" -type d -name __pycache__ -prune -exec rm -rf {} +
find "$res/python" "$res/.lab/model" -type f -name direct_url.json -delete
install_name_tool -id @rpath/libpython3.12.dylib "$res/python/lib/libpython3.12.dylib"
codesign --force --sign - "$res/python/lib/libpython3.12.dylib"
python3 -I - "$res/python/lib/python3.12/_sysconfigdata__darwin_darwin.py" "$pyhome" <<'PYTHON'
import sys
from pathlib import Path
path = Path(sys.argv[1])
contents = path.read_text().replace(sys.argv[2], "{prefix}")
path.write_text(contents + """
import sys
build_time_vars = {k: v.replace('{prefix}', sys.base_prefix) if isinstance(v, str) else v
                   for k, v in build_time_vars.items()}
""")
PYTHON
# Some child processes start Python in isolated mode, which ignores environment
# flags. Ship hash-checked stdlib bytecode with a neutral source prefix so they
# never write the installation path into the application on launch.
"$res/python/bin/python3.12" -I -B -m compileall -q -j 1 --invalidation-mode checked-hash \
  -s "$res/python" -p /posse/python -x '/site-packages/' "$res/python/lib/python3.12"
for size in 0.5 1.5;do
  src=$(node --import tsx --input-type=module -e 'import {modelPath} from "./controller/models.ts";console.log(modelPath(process.argv[1]))' "qwen-${size}b")
  mkdir "$res/models/qwen-${size}b"
  cp -L "$src"/{config.json,tokenizer.json,tokenizer_config.json,special_tokens_map.json,model.safetensors,model.safetensors.index.json,added_tokens.json,vocab.json,merges.txt} "$res/models/qwen-${size}b/"
done
python3 -I deploy/mac/models.py --stage "$res"
python3 -I deploy/mac/python-notices.py --stage "$res"
python3 -I deploy/mac/tools.py --stage "$res"
node deploy/mac/npm-notices.mjs --stage "$res"
node deploy/mac/rust-notices.mjs --stage "$res"
build=${POSSE_BUILD_NUMBER:-1}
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
<key>CFBundleShortVersionString</key><string>0.1.0</string>
<key>CFBundleVersion</key><string>$build</string>
<key>LSMinimumSystemVersion</key><string>15.0</string>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
swiftc -target arm64-apple-macosx15.0 -O deploy/mac/Launcher.swift -o "$app/Contents/MacOS/launcher"
"$app/Contents/MacOS/launcher" --check
python3 -I deploy/release/privacy.py "$app"
python3 -I lab/mac-native.py "$app"
node deploy/mac/promote.mjs "$work"
