#!/bin/bash
# Rebuild a trusted local tag in a disposable directory. No checkout or upgrade.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
root=$PWD
tag=${1:?Usage: bash deploy/mac/rebuild.sh milestone-1}
case "$tag" in
  milestone-[0-9]|milestone-1[0-3]|milestones-14-21|desktop/*|archive/research-prototype) ;;
  *) echo "Choose a tested desktop tag or milestone-0." >&2; exit 2 ;;
esac
git check-ref-format "refs/tags/$tag"
commit=$(git rev-parse --verify "refs/tags/$tag^{commit}")
git merge-base --is-ancestor "$commit" HEAD || { echo "Tag is outside this branch's history" >&2; exit 2; }
[[ "$(uname -sm)" == "Darwin arm64" ]] || { echo "Requires an Apple Silicon Mac" >&2; exit 2; }
unset PERSONAL_AI_DATA PERSONAL_AI_DATABASE LOCAL_MODEL CHECK_COMPUTERS
mkdir -p build
[[ ! -L build ]] || exit 1
work=$(mktemp -d "$root/build/replay-XXXXXX")
trap 'rm -rf -- "$work"' EXIT
echo "Checking $tag ($commit)"
git archive "$commit" | tar -xf - -C "$work"
cd "$work"
mkdir -p .lab/providers
# Reuse toolchains only. Never link the live .lab, workspace, VM or user accounts.
for dir in env model mac-python engines cargo rustup node-dist; do
  if [[ -d "$root/.lab/$dir" ]]; then ln -s "$root/.lab/$dir" ".lab/$dir"; fi
done
if [[ -f "$root/.lab/providers/server.tgz" ]]; then
  cp "$root/.lab/providers/server.tgz" .lab/providers/
fi
npm ci --prefer-offline --no-fund --no-audit
if [[ "$tag" == milestone-0 ]]; then
  npm test
  npm run check-ui
  npm run trial
else
  npm run package:mac
  shopt -s nullglob
  apps=(build/stage-*/*.app build/current/*.app)
  [[ ${#apps[@]} -eq 1 ]] || { echo "Expected one rebuilt app" >&2; exit 1; }
  node "$root/deploy/mac/verify-payload.mjs" "$tag" "$commit" "${apps[0]}/Contents/Resources"
fi
echo "Rebuilt $tag ($commit). Removing disposable output."
