#!/bin/sh
# Apply only a locally built, owner-approved image during an idle maintenance window.
set -eu
umask 077
cd "$(dirname "$0")/.."
project=${PAI_PROJECT:-personal-ai-linux}
. deploy/pin.sh
maintenance_lock
compose(){ docker compose -p "$project" --profile linux "$@"; }
case "${1:-status}" in
  stage)
    verify_image "${2:-}" || { echo 'Supply an installed sha256 image ID' >&2; exit 1; }
    printf '%s\n' "$2" >"$release/pending.new"
    mv "$release/pending.new" "$release/pending"
    echo "Staged $2"
    ;;
  status)
    echo "Selected $PAI_IMAGE"
    if [ -f "$release/pending" ]; then echo "Pending $(cat "$release/pending")"; fi
    compose ps
    ;;
  apply)
    [ -s "$release/pending" ] || exit 0
    candidate=$(cat "$release/pending")
    verify_image "$candidate" || exit 1
    [ ! -e "$release/restoring" ] || { echo 'Incomplete restore.' >&2; exit 1; }
    old=$(docker inspect --format '{{.Image}}' "$(compose ps --status running -q controller)")
    verify_image "$old" || { echo 'Previous image missing. Restore it before updating.' >&2; exit 1; }
    if [ "$candidate" = "$old" ]; then
      rm -f "$release/pending"
      echo 'Already running the staged image.'
      exit 0
    fi
    [ "$(compose exec -T database psql -U postgres -Atc "SELECT count(*) FROM runs WHERE status IN ('queued','running','review','writing','coordinating')")" = 0 ] || { echo 'Busy. Deferred.'; exit 0; }
    snapshot="$release/backup-$(date -u +%Y%m%dT%H%M%SZ)"
    if ! sh deploy/recovery.sh backup "$snapshot"; then
      compose start controller
      exit 1
    fi
    echo "$old" >"$snapshot/previous-image"
    # Preserve the snapshot and avoid automatic downgrade across a migration.
    mv "$release/pending" "$release/current"
    if ! sh deploy/linux.sh || [ "$(docker inspect --format '{{.Image}}' "$(compose ps -q controller)")" != "$candidate" ]; then
      compose stop controller
      rm -f .lab/linux/open.html
      echo "Stopped. Keep the failed volumes. Use ./posse rollback $snapshot with a new PAI_PROJECT after bringing this project down." >&2
      exit 1
    fi
    echo "Verified $candidate. Recovery snapshot $snapshot."
    ;;
  *) echo 'Use status, stage IMAGE_ID, or apply' >&2; exit 2;;
esac
