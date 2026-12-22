#!/bin/sh
set -eu
umask 077
# Only read the Docker secret as root. The workspace is writable by the controller.
setpriv --reuid=node --regid=node --init-groups --reset-env sh -ec '
  tmp=$(mktemp .lab/server/password.XXXXXXXX)
  cat > "$tmp"
  mv -fT "$tmp" .lab/server/password
' < /run/secrets/database_password
exec setpriv --reuid=node --regid=node --init-groups --reset-env env PAI_EXPO_PUSH="${PAI_EXPO_PUSH:-0}" PAI_LINEAR_CLIENT_ID="${PAI_LINEAR_CLIENT_ID:-}" PERSONAL_AI_DATABASE=container PATH=/usr/local/bin:/usr/bin:/bin node --import tsx controller/worker.ts
