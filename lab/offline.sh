#!/bin/sh
# Disposable VM only. Requires prebuilt images and an installed local model.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
export PAI_PROJECT="test-$(basename "$tmp" | tr '[:upper:]' '[:lower:]' | tr -d .)"
export COMPOSE_FILE=compose.yaml:deploy/offline.yaml
orig=$PAI_PROJECT
compose(){ docker compose -p "$PAI_PROJECT" --profile linux "$@"; }
cleanup(){
  PAI_PROJECT=$orig; compose down -v
  PAI_PROJECT=$orig-copy; compose down -v
  rm -rf -- "$tmp" ".lab/linux/$orig" ".lab/linux/$orig-copy" ".lab/linux/$orig-corrupt"
}
trap cleanup EXIT
compose up -d --wait database
(
 echo 'CREATE TABLE migrations(version integer PRIMARY KEY);'
 for n in 1 2 3 4 5 6 7 8 9; do
   cat controller/migrations/00$n.sql
   echo "INSERT INTO migrations VALUES ($n);"
 done
 echo "UPDATE bots SET name='Upgrade fixture' WHERE id='chief';"
) | compose exec -T database psql -X -U postgres -v ON_ERROR_STOP=1 >/dev/null
if [ "${1:-}" = x64 ]; then
  # The controller uses portable JS dependencies. No ARM binaries are executed here.
  docker run --rm --entrypoint tar personal-ai:dev -cf - node_modules package.json | tar -xf - -C "$tmp"
  mkdir -p "$tmp/.lab/server"
  cp .lab/compose/password "$tmp/.lab/server/"
  cp -R controller dist "$tmp/"
  mkdir "$tmp/lab"
  cp lab/offline.mjs lab/adapter.ts lab/connectors.ts lab/contracts.ts lab/protocol.ts "$tmp/lab/"
  docker run --rm --platform linux/amd64 --network "${orig}_default" -v "$tmp:/app" -w /app -e PERSONAL_AI_DATABASE=container node:trial-x64 sh -ec 'node --experimental-transform-types controller/worker.ts & worker=$!; trap "kill $worker" EXIT; node lab/offline.mjs --no-engine'
  exit
fi
compose up --no-build -d --wait controller
probe(){ compose exec -T -u node controller node --input-type=module - "$@" < lab/offline.mjs; }
probe
compose exec -T -u node controller sh -ec 'mkdir .lab/server/library-main-0; printf "offline fixture" >.lab/server/library-main-0/probe.txt'
sh deploy/recovery.sh backup "$tmp/snapshot"
compose down
export PAI_PROJECT=$orig-copy
sh deploy/recovery.sh restore "$tmp/snapshot"
compose up --no-build -d --wait controller
probe --restored
if sh deploy/recovery.sh restore "$tmp/snapshot"; then exit 1; fi
echo corrupt >> "$tmp/snapshot/workspace.dump"
export PAI_PROJECT=$orig-corrupt
if sh deploy/recovery.sh restore "$tmp/snapshot" 2>"$tmp/refusal"; then exit 1; fi
grep -q 'Snapshot checksums do not match' "$tmp/refusal"
echo 'Overwrite and corruption refused'
