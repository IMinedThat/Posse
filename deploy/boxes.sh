#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
export PATH="$PWD/.lab/bin:$PATH" LIMA_HOME="$PWD/.lab/lima"
if ! limactl shell trial -- true 2>/dev/null; then limactl start --tty=false trial; fi
limactl shell trial -- sh -ec '
 if ! command -v docker >/dev/null; then sudo -n apt-get update; sudo -n apt-get install -y docker.io docker-cli; fi
 sudo -n docker image inspect node:22-bookworm-slim >/dev/null 2>&1 || sudo -n docker pull node:22-bookworm-slim
 sudo -n install -m 755 /dev/stdin /opt/personal-ai/box.py
' < computers/box.py
touch .lab/boxes-enabled
