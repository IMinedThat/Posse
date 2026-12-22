#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
umask 077
project=${PAI_PROJECT:-personal-ai-linux}
. deploy/pin.sh
compose() { docker compose -p "$project" --profile linux "$@"; }
maintenance_lock
case "${1:-up}" in
  down) compose down; rm -f .lab/linux/open.html; exit ;;
  up) ;;
  *) echo "Use up or down" >&2; exit 2 ;;
esac
[ ! -e "$release/restoring" ] || { echo 'Incomplete restore. Inspect the failed project and restore into a fresh one.' >&2; exit 1; }
if [ -f "$release/current" ]; then
  verify_image "$PAI_IMAGE" || { echo 'Missing approved local release.' >&2; exit 1; }
fi
chmod 700 .lab/linux
. deploy/choices.sh
initial_choices "${POSSE_SETUP:-}"
prepare_password
sh deploy/model.sh small
if [ -f .lab/models/qwen-1.5b.gguf ] || [ "${POSSE_MODEL:-small}" = large ]; then
  sh deploy/model.sh large
fi
# Only the public model must be readable by the container's unprivileged user.
chmod 711 .lab/models
if [ "${PAI_OFFLINE:-0}" = 1 ]; then
  compose up -d --no-build --pull never --wait
else
  compose up -d --build --wait
fi
tmp=$(mktemp .lab/linux/launch.XXXXXX)
trap 'rm -f "$tmp"' EXIT
for n in $(seq 1 60); do
  if check_workspace_route; then
    :
  else
    [ "$?" = 1 ] || exit 1
    sleep 1
    continue
  fi
  # Never copy a permanent owner credential out of an older controller image.
  if [ ! -f "$release/current" ]; then
    docker inspect --format '{{.Image}}' "$(compose ps -q controller)" > "$release/initial"
    verify_image "$(cat "$release/initial")"
    mv "$release/initial" "$release/current"
  fi
  printf '%s\n' '<meta http-equiv="refresh" content="0;url=http://127.0.0.1:4319/">' > "$tmp"
  mv "$tmp" .lab/linux/open.html
  rm -f "$release/setup"
  echo "Ready. Run ./posse login and pair at http://127.0.0.1:4319/."
  exit 0
done
echo "Workspace did not start. Check docker compose -p $project --profile linux logs controller." >&2
exit 1
