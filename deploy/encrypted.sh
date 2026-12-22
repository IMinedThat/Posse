#!/bin/sh
# Use a private temporary filesystem for the plaintext staging files.
set -eu
umask 077
cd "$(dirname "$0")/.."
command -v age >/dev/null || { echo 'Install age on the host.' >&2; exit 1; }
file=${2:?Supply an absolute path for the encrypted archive}
key=${3:?Supply a recipient file for export or identity file for import}
case "$file" in /*) ;; *) echo 'Use an absolute archive path.' >&2; exit 2 ;; esac
[ -r "$key" ] || { echo 'Cannot read key file.' >&2; exit 1; }
tmp=$(mktemp -d "${POSSE_TMPDIR:-/dev/shm}/posse-backup.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
case "$1" in
 export)
    [ ! -e "$file" ] && [ ! -L "$file" ] || { echo 'Refusing to overwrite an archive.' >&2; exit 1; }
    # Validate the recipients and destination before interrupting service.
    stage=$(mktemp "$file.part.XXXXXXXX")
    trap 'rm -rf -- "$tmp"; rm -f -- "$stage"' EXIT
    age -R "$key" </dev/null >/dev/null
    result=0
    ./posse backup "$tmp/data" || result=$?
    case "$result" in 0|75) ;; *) exit "$result" ;; esac
    tar -C "$tmp/data" -cf "$tmp/snapshot.tar" SHA256SUMS workspace.dump library.tar controller-image
    age -R "$key" -o "$stage" "$tmp/snapshot.tar"
    ln -T "$stage" "$file"
    echo "Encrypted snapshot saved."
    exit "$result"
    ;;
 import)
    age -d -i "$key" -o "$tmp/snapshot.tar" "$file"
    mkdir "$tmp/data"
    members=$(tar -tf "$tmp/snapshot.tar")
    set -- SHA256SUMS workspace.dump library.tar
    if [ "$members" = "$(printf '%s\n' "$@" controller-image)" ]; then
      set -- "$@" controller-image
    elif [ "$members" != "$(printf '%s\n' "$@")" ]; then
      echo "Unexpected archive contents." >&2; exit 1
    fi
    tar --no-same-owner -C "$tmp/data" -xf "$tmp/snapshot.tar" "$@"
    for name in "$@"; do
      [ -f "$tmp/data/$name" ] && [ ! -L "$tmp/data/$name" ] || exit 1
    done
    ./posse restore "$tmp/data"
    ;;
 *) exit 2 ;;
esac
