#!/bin/sh
# Read-only local release checks. No uploading, signing, or publishing.
set -eu
cd "$(dirname "$0")/../.."
usage() {
  echo 'Usage: check.sh [--source-only | /path/to/Posse.app]' >&2
  exit 2
}
[ "$#" -le 1 ] || usage
case "${1:-}" in
  --source-only) ;;
  -*) usage ;;
esac
fail=0
block() { echo "Blocked: $1" >&2; fail=1; }
[ -z "$(git status --porcelain)" ] || block "working tree has pending edits"
python3 -I deploy/release/scope.py --tracked || block "source scope or reviewed media mismatch"
[ "$(git rev-parse --is-shallow-repository)" = false ] || block "use a complete release history"
private_history=$(git log --all -1 --format=%H -- docs/handoff.md docs/desktop-implementation-plan.md docs/development-log.md) || block "cannot inspect release history"
[ -z "$private_history" ] || block "internal planning documents remain in reachable history"
if git rev-parse --verify --quiet 'desktop/private-beta-1^{commit}' >/dev/null && git merge-base --is-ancestor desktop/private-beta-1 HEAD; then
  block "private development history present; prepare a reviewed, history-free release tree"
fi
git describe --exact-match --match 'v[0-9]*' HEAD >/dev/null 2>&1 || block "no annotated release tag on HEAD"
cmp -s LICENSE deploy/release/LICENSE-2.0.txt || block "launch license not applied"
[ -s NOTICE ] && cmp -s NOTICE deploy/release/NOTICE.template || block "review and install release notices"
for file in LICENSE NOTICE public/third-party/bloub.txt; do
  git ls-files --error-unmatch "$file" >/dev/null 2>&1 || block "untracked or missing $file"
done
if command -v gitleaks >/dev/null; then
  gitleaks git --redact=100 --log-opts=--all . || block "history scan failed"
else
  block "install gitleaks to check history"
fi
if [ "${1:-}" = --source-only ]; then
  [ "$fail" = 0 ] || exit 1
  echo "Source checks passed. Manual review is still required. Mac distribution was not checked."
  exit 0
fi
if [ "$(uname)" = Darwin ]; then
  app="${1:-build/current/Posse.app}"
  node deploy/release/channel.mjs "$app" || block "release update channel mismatch"
  node deploy/mac/rust-notices.mjs --verify "$app/Contents/Resources" || block "Rust notice inventory failed"
  node deploy/mac/npm-notices.mjs --verify "$app/Contents/Resources" || block "npm notice inventory failed"
  python3 -I deploy/mac/models.py --verify "$app/Contents/Resources" || block "local inference inventory failed"
  python3 -I deploy/mac/python-notices.py --signed "$app/Contents/Resources" || block "Python notices failed"
  python3 -I deploy/mac/tools.py --signed "$app/Contents/Resources" || block "Mac tool notices failed"
  python3 -I deploy/release/privacy.py "$app" || block "application metadata check failed"
  python3 -I lab/mac-native.py --check "$app" || block "native architecture review failed"
  codesign --verify --strict --deep "$app" && codesign -dv --verbose=4 "$app" 2>&1 | grep -q '^Authority=Developer ID Application:' || block "Developer ID application signature required"
  xcrun stapler validate "$app" >/dev/null 2>&1 || block "missing or invalid notarization ticket"
  spctl --assess --type execute "$app" || block "Gatekeeper assessment failed"
else
  block "run Mac distribution checks on macOS"
fi
[ "$fail" = 0 ] || exit 1
echo "Mechanical checks passed. Manual distribution review is still required."
