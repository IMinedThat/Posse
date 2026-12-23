#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
export PATH="$PWD/.lab/bin:$PATH" LIMA_HOME="$PWD/.lab/lima"
# This repo's dedicated, mount-free test VM. Never install on the host.
if ! test -f "$LIMA_HOME/trial/lima.yaml"; then
  limactl create --name=trial --cpus=3 --memory=4 --disk=14 --mount-none --tty=false template:debian
fi
if ! limactl shell trial -- true 2>/dev/null; then limactl start --tty=false trial; fi
tar -C computers --no-xattrs -cf - install.sh runtime.sh start.html screen.py browser.cjs -C ../node_modules playwright-core | limactl shell trial -- sh -c '
 set -eu
 d=$(mktemp -d)
 trap "rm -rf \"$d\"" EXIT
 cd "$d"
 tar xf -
 sudo -n sh install.sh
'
touch .lab/computers-enabled
# The local development preview keeps separate guest users. Never bundle SSH keys.
if [ "$(uname)" = Darwin ]; then
  umask 077
  preview="$HOME/Library/Application Support/Personal AI Preview"
  [ -d "$preview" ] || preview="$HOME/Library/Application Support/Posse"
  mkdir -p "$preview"
  printf '%s' "$PWD/.lab" >"$preview/computer-runtime"
fi
