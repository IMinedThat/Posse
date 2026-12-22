#!/bin/sh
# Offline logical backup. Always restore to a fresh project.
set -eu
umask 077
cd "$(dirname "$0")/.."
project=${PAI_PROJECT:-personal-ai-linux}
. deploy/pin.sh
compose() { docker compose -p "$project" --profile linux "$@"; }
db() { compose exec -T database "$@"; }
sql() { db psql -X -v ON_ERROR_STOP=1 -At -U postgres -d postgres "$@"; }
workspace() { compose run --rm -T --no-deps --user node --entrypoint sh controller -ec "$1"; }
dir=${2:?Supply a private snapshot directory}
maintenance_lock
case "$1" in
backup)
  [ ! -e "$release/restoring" ] || { echo 'Incomplete restore.' >&2; exit 1; }
  running=$(compose ps --status running -q controller)
  [ -n "$running" ] || { echo 'Start the controller before backup.' >&2; exit 1; }
  PAI_IMAGE=$(docker inspect --format '{{.Image}}' "$running")
  verify_image "$PAI_IMAGE" || { echo 'Cannot identify the running controller.' >&2; exit 1; }
  mkdir -m 700 "$dir"
  printf '%s\n' "$PAI_IMAGE" > "$dir/controller-image"
  compose stop controller
  [ "$(sql -c "SELECT count(*) FROM runs WHERE status IN ('queued','running','review','writing','coordinating')")" = 0 ] || {
    echo 'Active tasks. Restart and finish or cancel them before backup.' >&2; exit 1; }
  db pg_dump -U postgres -Fc --schema=public --exclude-table-data=public.devices --exclude-table-data=public.client_grants --exclude-table-data=public.client_turns --no-owner postgres > "$dir/workspace.dump"
  workspace 'cd .lab/server; set --; for d in library-*; do if [ -d "$d" ] && [ ! -L "$d" ]; then set -- "$@" "$d"; fi; done; tar -cf - --files-from /dev/null "$@"' > "$dir/library.tar"
  (cd "$dir"; sha256sum workspace.dump library.tar controller-image > SHA256SUMS)
  echo 'Snapshot complete. Controller remains stopped.'
  ;;
restore|rollback)
  if [ -e "$release/restoring" ] || [ -e "$release/current" ] || [ -e "$release/pending" ]; then
    echo 'Choose a new PAI_PROJECT with no release state.' >&2; exit 1
  fi
  recorded=
  if [ -e "$dir/controller-image" ] || [ -L "$dir/controller-image" ]; then
    [ -f "$dir/controller-image" ] && [ ! -L "$dir/controller-image" ] || exit 1
    recorded=$(cat "$dir/controller-image")
    image_id "$recorded" || { echo 'Invalid controller image in snapshot.' >&2; exit 1; }
  fi
  (
    cd "$dir"
    for file in SHA256SUMS workspace.dump library.tar; do
      [ -f "$file" ] && [ ! -L "$file" ] || { echo "Invalid snapshot file" >&2; exit 1; }
    done
    # Compare only the fixed member list, including the image for new backups.
    set -- workspace.dump library.tar
    if [ -n "$recorded" ]; then set -- "$@" controller-image; fi
    sha256sum "$@" | cmp - SHA256SUMS || {
      echo "Snapshot checksums do not match." >&2; exit 1
    }
  )
  if [ "$1" = rollback ]; then
    [ -z "${POSSE_RESTORE_IMAGE:-}" ] || { echo 'Rollback requires the original controller.' >&2; exit 1; }
    [ -f "$dir/previous-image" ] && [ ! -L "$dir/previous-image" ] || {
      echo 'Use a trusted update snapshot with its previous-image file.' >&2; exit 1
    }
    PAI_IMAGE=$(cat "$dir/previous-image")
    [ -z "$recorded" ] || [ "$recorded" = "$PAI_IMAGE" ] || {
      echo 'Rollback image differs from the backed-up controller.' >&2; exit 1
    }
  elif [ -n "${POSSE_RESTORE_IMAGE:-}" ]; then
    PAI_IMAGE=$POSSE_RESTORE_IMAGE
    echo 'Using the explicitly selected replacement controller.' >&2
  elif [ -n "$recorded" ]; then
    PAI_IMAGE=$recorded
  else
    echo 'Legacy snapshot without controller ID. Using the local development tag.' >&2
    PAI_IMAGE=$(docker image inspect --format '{{.Id}}' "$PAI_IMAGE")
  fi
  verify_image "$PAI_IMAGE" || {
    echo 'Load the matching controller image before restoring. See docs/self-hosting.md for replacement hosts.' >&2
    exit 1
  }
  existing=$(compose ps -aq)
  [ -z "$existing" ] || { echo 'Use a new empty Compose project.' >&2; exit 1; }
  volumes=$(docker volume ls -q)
  for suffix in database workspace; do
    if printf '%s\n' "$volumes" | grep -Fxq "${project}_$suffix"; then
      echo 'Existing volume. Refusing restore.' >&2; exit 1
    fi
  done
  prepare_password
  # Persist the selected image before touching any volume. An interrupted restore
  # must never start a controller against a partially sanitized database.
  printf '%s\n' "$PAI_IMAGE" >"$release/restoring"
  compose up --pull never --wait -d database
  [ "$(sql -c "SELECT count(*) FROM pg_tables WHERE schemaname='public'")" = 0 ]
  # The schema-filtered dump recreates public. RESTRICT refuses any contents.
  sql -c "DROP SCHEMA public RESTRICT"
  db pg_restore -U postgres --no-owner --no-acl --single-transaction -d postgres < "$dir/workspace.dump"
  sql < deploy/restore.sql
  workspace 'cd .lab/server; tar -xf - --no-same-owner' < "$dir/library.tar"
  mv "$release/restoring" "$release/current"
  echo "Restored $project with $PAI_IMAGE. Run ./posse up, review routines and reauthorize grants."
  ;;
*) exit 2 ;;
esac
