#!/bin/bash
# Local source-only rehearsal from a trusted checkout. No remote or release tag is created on the project.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
command -v gitleaks >/dev/null || { echo 'Install Gitleaks first.' >&2; exit 1; }
for variable in GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES; do
  [[ -z "${!variable:-}" ]] || { echo "Unset $variable before rehearsing" >&2; exit 1; }
done
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
sha=$(git rev-parse --verify HEAD)
file="build/release/Posse-$sha.tar.gz"
gitleaks git --redact=100 --log-opts=--all .
bash deploy/release/source.sh
cp "$file" "$work/first"
bash deploy/release/source.sh
cmp "$file" "$work/first"
tar xzf "$file" -C "$work"
(
  cd "$work/Posse"
  [[ "$(cat SOURCE-COMMIT)" = "$sha" ]]
  grep -Fq '**Very early beta.**' README.md
  python3 -I deploy/release/scope.py --tree .
  export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
  export GIT_AUTHOR_NAME="Local review" GIT_AUTHOR_EMAIL=review@example.invalid
  export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"
  git init -q --template=
  [[ "$(git rev-parse --show-toplevel)" = "$(pwd -P)" ]]
  git add -f .
  git commit -qm "Disposable source rehearsal"
  npm ci --prefer-offline --no-audit --no-fund
  npm run build
  npm test
  if sh deploy/release/check.sh --source-only >"$work/untagged" 2>&1; then exit 1; fi
  grep -q 'no annotated release tag' "$work/untagged"
  git tag -a v0.0.0-fixture -m "Disposable local test"
  sh deploy/release/check.sh --source-only
)
echo "Rehearsed $sha locally. The source archive remains private."
