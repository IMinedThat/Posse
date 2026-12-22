#!/bin/sh
# Run only on a disposable Linux host with both ports free and local images.
set -eu
umask 077
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
base="rollback-$(basename "$tmp" | tr '[:upper:]' '[:lower:]' | tr -d .)"
export PAI_PROJECT="$base" PAI_OFFLINE=1 COMPOSE_FILE=compose.yaml
compose(){ docker compose -p "$PAI_PROJECT" --profile linux "$@"; }
candidate="posse-fixture:$base"
cleanup(){
  for suffix in '' -hidden -rollback -broken -import -legacy -replacement; do
    PAI_PROJECT="$base$suffix"
    compose down -v || :
  done
  docker image rm "$candidate" >/dev/null 2>&1 || :
  rm -rf -- "$tmp"
}
refuse(){
  if "$@" >"$tmp/refusal" 2>&1; then echo "Unexpected success: $1 $2" >&2; exit 1; fi
}
cp -R posse compose.yaml deploy "$tmp/"
mkdir -p "$tmp/.lab/models"
cp --reflink=auto .lab/models/qwen.gguf "$tmp/.lab/models/"
cd "$tmp"
trap cleanup EXIT
old=$(docker image inspect -f '{{.Id}}' personal-ai:dev)
printf 'FROM personal-ai:dev\nLABEL posse.test=%s\n' "$base" | docker build --network none -t "$candidate" - >/dev/null
next=$(docker image inspect -f '{{.Id}}' "$candidate")
test "$next" != "$old"
# Start on a different immutable image than the mutable development tag.
release=".lab/linux/$base"
mkdir -p "$release"
echo "$next" >"$release/current"
./posse up
./posse login >/dev/null
grep -Fxq '<meta http-equiv="refresh" content="0;url=http://127.0.0.1:4319/">' .lab/linux/open.html
printf '%s\n' 'Existing launcher' > "$tmp/first"
cp "$tmp/first" .lab/linux/open.html
(
  export PAI_PROJECT="$base-hidden" COMPOSE_FILE=compose.yaml:deploy/offline.yaml
  refuse ./posse up
  grep -q 'different workspace' "$tmp/refusal"
  refuse ./posse doctor
  grep -q 'different workspace' "$tmp/refusal"
  refuse ./posse login
  grep -q 'different workspace' "$tmp/refusal"
  cmp .lab/linux/open.html "$tmp/first"
  compose down -v
)
echo 'Different loopback workspace rejected at startup, doctor and login'
compose exec -T -u node controller sh -ec 'mkdir .lab/server/library-main-0; echo restored >.lab/server/library-main-0/check.txt'
(
  exec 8>>"$release/lock"
  flock -n 8
  refuse ./posse down
  grep -q 'Maintenance already running' "$tmp/refusal"
  refuse ./posse backup "$tmp/blocked"
  test ! -e "$tmp/blocked"
)
sh deploy/maintain.sh stage "$next"
sh deploy/maintain.sh apply
test ! -e "$release/pending"
test -z "$(find "$release" -name 'backup-*')"
age-keygen -o "$tmp/identity" 2>/dev/null
age-keygen -y "$tmp/identity" >"$tmp/recipients"
# Invalid recipient files must not cause downtime.
ctrl=$(compose ps -q controller)
started=$(docker inspect -f '{{.State.StartedAt}}' "$ctrl")
echo invalid >"$tmp/bad-recipients"
refuse ./posse export "$tmp/invalid.age" "$tmp/bad-recipients"
test ! -e "$tmp/invalid.age"
test "$started" = "$(docker inspect -f '{{.State.StartedAt}}' "$ctrl")"
./posse backup "$tmp/manual"
./posse login >/dev/null
./posse export "$tmp/transfer.age" "$tmp/recipients"
./posse login >/dev/null
# Fail just the restart. Preserve the completed export for an actual import below.
mkdir "$tmp/fixture"
cat >"$tmp/fixture/docker" <<'SH'
#!/bin/sh
case "$*" in *" start controller") exit 1 ;; esac
exec "$REAL_DOCKER" "$@"
SH
chmod +x "$tmp/fixture/docker"
status=0
REAL_DOCKER=$(command -v docker) PATH="$tmp/fixture:$PATH" ./posse export "$tmp/rescue.age" "$tmp/recipients" || status=$?
test "$status" = 75
test -s "$tmp/rescue.age"
./posse up
./posse login >/dev/null
echo 'Backup readiness, invalid recipients and encrypted restart failure recovery passed'
sh deploy/maintain.sh stage "$old"
sh deploy/maintain.sh apply
test "$(docker inspect -f '{{.Image}}' "$(compose ps -q controller)")" = "$old"
set -- "$release"/backup-*
test "$#" = 1
snapshot=$1
test "$(cat "$snapshot/previous-image")" = "$next"
cmp "$snapshot/previous-image" "$snapshot/controller-image"
./posse down
export PAI_PROJECT="$base-rollback"
./posse rollback "$snapshot"
./posse up
test "$(docker inspect -f '{{.Image}}' "$(compose ps -q controller)")" = "$next"
compose exec -T -u node controller grep -qx restored .lab/server/library-main-0/check.txt
refuse ./posse rollback "$snapshot"
./posse down
docker volume inspect "${base}_database" "${base}_workspace" >/dev/null
echo 'Maintenance exclusion, no-op update, distinct image update and exact rollback passed'
export PAI_PROJECT="$base-broken"
cp -R "$snapshot" broken
echo "$old" >broken/previous-image
refuse ./posse rollback broken
grep -q 'differs from' "$tmp/refusal"
echo invalid >broken/previous-image
refuse ./posse rollback broken
test ! -e ".lab/linux/$PAI_PROJECT/restoring"
cp "$snapshot/previous-image" broken/
echo "$old" >broken/controller-image
refuse ./posse restore broken
grep -q 'checksums do not match' "$tmp/refusal"
cp "$snapshot/controller-image" broken/
refuse env POSSE_RESTORE_IMAGE="$old" ./posse rollback broken
refuse env POSSE_RESTORE_IMAGE=personal-ai:dev ./posse restore broken
test ! -e ".lab/linux/$PAI_PROJECT/restoring"
echo interrupted >broken/library.tar
(cd broken && sha256sum workspace.dump library.tar controller-image > SHA256SUMS)
refuse ./posse rollback broken
test -s ".lab/linux/$PAI_PROJECT/restoring"
refuse ./posse up
grep -q 'Incomplete restore' "$tmp/refusal"
./posse down
echo 'Invalid image and partial restore refused'
export PAI_PROJECT="$base-import"
# Simulate a replacement checkout without the source database password.
mv .lab/compose/password "$tmp/source-password"
./posse import "$tmp/rescue.age" "$tmp/identity"
test -s .lab/compose/password
! cmp -s .lab/compose/password "$tmp/source-password" || exit 1
./posse up
./posse doctor
test "$(docker inspect -f '{{.Image}}' "$(compose ps -q controller)")" = "$next"
compose exec -T -u node controller grep -qx restored .lab/server/library-main-0/check.txt
echo 'Encrypted recovery with a fresh database password passed'

# Release the disposable import volumes before testing the other formats.
compose down -v
export PAI_PROJECT="$base-legacy"
mkdir legacy
cp "$snapshot/workspace.dump" "$snapshot/library.tar" legacy/
(cd legacy && sha256sum workspace.dump library.tar > SHA256SUMS)
tar -C legacy -cf - SHA256SUMS workspace.dump library.tar | age -R "$tmp/recipients" -o "$tmp/legacy.age"
./posse import "$tmp/legacy.age" "$tmp/identity"
test "$(cat ".lab/linux/$PAI_PROJECT/current")" = "$old"
compose down -v
echo 'Legacy encrypted archive imported with the local development image'

export PAI_PROJECT="$base-replacement"
cp -R "$snapshot" missing
printf 'sha256:%064d\n' 0 >missing/controller-image
(cd missing && sha256sum workspace.dump library.tar controller-image > SHA256SUMS)
refuse ./posse restore missing
grep -q 'Load the matching controller image' "$tmp/refusal"
test ! -e ".lab/linux/$PAI_PROJECT/restoring"
if docker volume inspect "${PAI_PROJECT}_database" >/dev/null 2>&1; then exit 1; fi
POSSE_RESTORE_IMAGE="$old" ./posse restore missing
test "$(cat ".lab/linux/$PAI_PROJECT/current")" = "$old"
compose run --rm -T --no-deps --user node --entrypoint grep controller -qx restored .lab/server/library-main-0/check.txt
echo 'Missing image refused before database creation and explicit replacement passed'
