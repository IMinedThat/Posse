#!/bin/sh
# Install only on a dedicated Linux guest under the owner's control.
set -eu
cd "$(dirname "$0")/.."
[ "$(id -u)" = 0 ] || { echo "Run as root on a dedicated Debian host." >&2; exit 1; }
[ -e /run/systemd/system ] && [ -f /etc/debian_version ] || { echo 'Requires Debian with systemd.' >&2; exit 1; }
for role in main scout shared; do
  if id "pai-$role" >/dev/null 2>&1 && [ ! -e /opt/personal-ai/display.py ]; then
    echo "Existing account pai-$role. Use a fresh guest." >&2; exit 1
  fi
done
image=$(docker compose -p "${PAI_PROJECT:-personal-ai-linux}" --profile linux ps -q controller)
[ -n "$image" ] || { echo 'Run ./posse up first.' >&2; exit 1; }
# The app was called AnyBot until December 2026. Retire its screen service.
if [ -e /etc/systemd/system/anybot-screen.socket ]; then
  systemctl disable --now anybot-screen.socket
  systemctl stop 'anybot-screen@*.service'
  rm -f /etc/systemd/system/anybot-screen.socket /etc/systemd/system/anybot-screen@.service /etc/tmpfiles.d/anybot-private.conf
fi
umask 022
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
docker cp "$image:/app/node_modules/playwright-core" "$tmp/playwright-core"
cp computers/install.sh computers/runtime.sh computers/start.html computers/screen.py computers/browser.cjs "$tmp/"
(cd "$tmp"; POSSE_SERVER=1 sh install.sh)
install -m 644 computers/display.py /opt/personal-ai/display.py
install -m 644 computers/posse-screen.socket computers/posse-screen@.service /etc/systemd/system/
echo 'd /run/posse-private 0700 root root -' > /etc/tmpfiles.d/posse-private.conf
systemd-tmpfiles --create /etc/tmpfiles.d/posse-private.conf
systemctl daemon-reload
systemctl enable --now posse-screen.socket
mkdir -p .lab/linux
touch .lab/linux/screens
echo 'Run ./posse up again to attach the private display socket.'
