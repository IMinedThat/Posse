#!/bin/sh
# Disposable install with preloaded images and model. Keep existing launchers untouched.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
export PAI_PROJECT="install-$(basename "$tmp" | tr '[:upper:]' '[:lower:]' | tr -d .)"
export PAI_OFFLINE=1
cp compose.yaml "$tmp"
cp -R deploy "$tmp"
mkdir -p "$tmp/.lab/models"
cp .lab/models/qwen.gguf "$tmp/.lab/models/"
cd "$tmp"
compose(){ docker compose -p "$PAI_PROJECT" --profile linux "$@"; }
cleanup(){ compose down -v; if [ -n "${image:-}" ]; then docker image rm "$image" || true; fi; cd /; rm -rf "$tmp"; }
trap cleanup EXIT
start=$(date +%s%3N)
sh deploy/linux.sh
echo "Fresh start $(( $(date +%s%3N) - start )) ms"
test -s .lab/linux/open.html
grep -Fxq '<meta http-equiv="refresh" content="0;url=http://127.0.0.1:4319/">' .lab/linux/open.html
owner_id(){ compose exec -T -u node controller sha256sum .lab/server/owner; }
first=$(owner_id)
test -n "$first"
compose exec -T -u node controller test ! -e .lab/server/open.html
sleep 3
for service in controller database; do
  container=$(compose ps -q "$service")
  pid=$(docker inspect -f '{{.State.Pid}}' "$container")
  stat=/sys/fs/cgroup$(cut -d : -f3 /proc/"$pid"/cgroup)/cpu.stat
  initial=$(awk '/^usage_usec /{print $2}' "$stat")
  sleep 10
  final=$(awk '/^usage_usec /{print $2}' "$stat")
  echo "$service cgroup CPU microseconds in 10 s $((final-initial))"
done
sh deploy/linux.sh down
test ! -f .lab/linux/open.html
sh deploy/linux.sh
test "$first" = "$(owner_id)"
echo "Owner persisted without exporting a permanent credential"
if sh deploy/maintain.sh stage invalid; then exit 1; fi
# Build a distinct, offline candidate from the prepared controller. No new dependencies.
image=$(printf 'FROM personal-ai:dev\nLABEL personal-ai-test=%s\n' "$PAI_PROJECT" | docker build --network none -q -)
test "$image" != "$(docker image inspect --format '{{.Id}}' personal-ai:dev)"
sh deploy/maintain.sh stage "$image"
sh deploy/maintain.sh apply
test "$first" = "$(owner_id)"
test -s .lab/linux/"$PAI_PROJECT"/backup-*/previous-image
sh deploy/maintain.sh apply
echo "Staged release, snapshot, owner retention and repeat no-op passed"
