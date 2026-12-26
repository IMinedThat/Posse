#!/bin/sh
set -eu
umask 077
# Only read the Docker secret as root. The workspace is writable by the controller.
setpriv --reuid=node --regid=node --init-groups --reset-env sh -ec '
  tmp=$(mktemp .lab/server/password.XXXXXXXX)
  cat > "$tmp"
  mv -fT "$tmp" .lab/server/password
' < /run/secrets/database_password
# Pass the optional push credential through a descriptor, never through argv.
# Prefer a Docker secret when mounted by a private Compose override.
if [ "${PAI_EXPO_PUSH:-0}" != 1 ]; then
  exec 3</dev/null
elif [ -f /run/secrets/expo_access_token ]; then
  exec 3</run/secrets/expo_access_token
else
  exec 3<<EOF
${PAI_EXPO_ACCESS_TOKEN:-}
EOF
fi
unset PAI_EXPO_ACCESS_TOKEN
exec setpriv --reuid=node --regid=node --init-groups --reset-env env \
  PAI_EXPO_PUSH="${PAI_EXPO_PUSH:-0}" PERSONAL_AI_DATABASE=container PATH=/usr/local/bin:/usr/bin:/bin sh -ec '
  PAI_EXPO_ACCESS_TOKEN=$(cat <&3)
  exec 3<&-
  if [ -n "$PAI_EXPO_ACCESS_TOKEN" ]; then export PAI_EXPO_ACCESS_TOKEN; fi
  exec node --import tsx controller/worker.ts
'
