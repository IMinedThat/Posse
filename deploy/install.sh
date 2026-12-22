#!/bin/sh
# Install from a local checkout only. Never fetch or run a remote shell script.
set -eu
cd "$(dirname "$0")/.."
umask 077
[ "$(uname -s)" = Linux ] || { echo 'Run on the Linux server. On a Mac use the desktop app.' >&2; exit 1; }
[ "$#" -le 1 ] || { echo "Unexpected install options." >&2; exit 2; }
. deploy/choices.sh
validate_choices
case "${1:-}" in
  --install-deps)
    [ "$(id -u)" = 0 ] || { echo "Use sudo ./posse install --install-deps on a dedicated Debian 13 server." >&2; exit 1; }
    . /etc/os-release
    [ "$ID" = debian ] && [ "${VERSION_ID:-}" = 13 ] && [ -d /run/systemd/system ] || {
      echo 'Automatic dependency installation requires Debian 13 with systemd. See docs/self-hosting.md for manual setup.' >&2; exit 1
    }
    export DEBIAN_FRONTEND=noninteractive
    packages="curl util-linux coreutils diffutils age"
    if ! command -v docker >/dev/null; then
      packages="$packages docker.io docker-cli docker-compose"
    elif ! docker compose version >/dev/null 2>&1; then
      echo "Install Compose v2 from your existing Docker distribution first." >&2
      exit 1
    fi
    apt-get update -qq
    apt-get -o DPkg::Lock::Timeout=180 install -y --no-remove --no-install-recommends $packages
    systemctl enable --now docker
    ;;
  '') ;;
  *) echo 'Usage: ./posse install [--install-deps]' >&2; exit 2 ;;
esac
POSSE_SETUP=install ./posse up || {
  echo "Setup stopped. Keep .lab and volumes intact. Check Docker, disk space and ports 4319 and 55444, then retry ./posse install." >&2
  exit 1
}
if [ "${POSSE_SCREENS:-0}" = 1 ]; then
  sh deploy/screens.sh
  ./posse up
fi
./posse doctor
echo 'On a trusted terminal run ./posse login. For a remote server see docs/self-hosting.md for the private tunnel.'
