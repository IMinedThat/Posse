#!/bin/bash
# Single-owner local provisioning rehearsal. Never copy a controller workspace.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$PWD/.lab/bin:$PATH" LIMA_HOME="$PWD/.lab/lima"
id=${2:?use a short lowercase workspace name}
[[ "$id" =~ ^[a-z][a-z0-9]{1,14}$ ]] || exit 2
name="pilot-$id"
guest(){ ssh -F "$LIMA_HOME/$name/ssh.config" "lima-$name" "$@"; }
sourcevm(){ ssh -F "$LIMA_HOME/trial/ssh.config" lima-trial "$@"; }
case "$1" in
create)
  test ! -e "$LIMA_HOME/$name"
  limactl create --plain --mount-none --name="$name" --cpus=2 --memory=3 --disk=10 --tty=false template:debian
  limactl start --tty=false "$name"
  guest 'sudo -n apt-get update -qq && sudo -n apt-get install -y --no-install-recommends docker.io docker-cli docker-compose curl'
  ;;
install)
  guest 'test ! -e personal-ai && mkdir -m700 -p personal-ai/.lab/models'
  sourcevm 'sudo -n docker save postgres:17-alpine personal-ai:dev' | guest 'sudo -n docker load'
  sourcevm 'cat personal-ai/.lab/models/qwen.gguf' | guest 'cat >personal-ai/.lab/models/qwen.gguf; echo "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db  personal-ai/.lab/models/qwen.gguf" | sha256sum -c -'
  COPYFILE_DISABLE=1 tar -cf - posse compose.yaml deploy | guest 'cd personal-ai && tar xf - && sudo -n env PAI_OFFLINE=1 sh deploy/linux.sh'
  ;;
health) guest 'cd personal-ai && sudo -n ./posse doctor' ;;
connect) ssh -F "$LIMA_HOME/$name/ssh.config" -o ExitOnForwardFailure=yes -N -L 127.0.0.1:4319:127.0.0.1:4319 "lima-$name" ;;
stop) limactl stop "$name" ;;
start) limactl start --tty=false "$name" ;;
*) exit 2 ;;
esac
