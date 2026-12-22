#!/bin/sh
# Run only in the dedicated Debian guest.
set -eu
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y --no-install-recommends nodejs xvfb xauth xdotool openbox dbus-x11 mousepad chromium chromium-sandbox python3-pil fonts-liberation xclip libglib2.0-bin x11-utils wmctrl python3-pyatspi at-spi2-core galculator thunar xterm
for suffix in "" "-test" "-preview"; do
  if [ "${POSSE_SERVER:-0}" = 1 ] && [ -n "$suffix" ]; then continue; fi
  group=pai-files$suffix
  getent group "$group" >/dev/null || groupadd --system "$group"
  for role in main scout shared; do
    name=pai$suffix-$role
    if ! id "$name" >/dev/null 2>&1; then
      useradd -K SUB_UID_COUNT=0 -K SUB_GID_COUNT=0 --create-home --user-group --shell /usr/sbin/nologin "$name"
    fi
    chmod 700 "/home/$name"
    usermod -aG "$group" "$name"
  done
  install -d -o root -g "$group" -m 3770 "/srv/personal-ai$suffix"
done
install -d -m 755 /opt/personal-ai
sh runtime.sh
