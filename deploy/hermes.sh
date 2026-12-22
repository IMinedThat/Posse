#!/bin/sh
# Install upstream's frozen source environment without touching the owner's CLI.
set -eu
cd "$(dirname "$0")/.."
rev=$(cat controller/hermes-revision)
[ "${#rev}" = 40 ] && ! printf '%s' "$rev" | grep -q '[^0-9a-f]' || exit 2
case "${1:-}" in
  --container) root=/opt/anybot/engines; umask 022 ;;
  '') root="$HOME/.local/share/anybot/engines"; umask 077 ;;
  *) exit 2 ;;
esac
dest="$root/hermes-$rev"
command -v uv >/dev/null || { echo 'Install uv first.' >&2; exit 1; }
if [ ! -e "$dest" ]; then
  mkdir -p "$root"
  mkdir "$dest"
  trap 'rm -rf -- "$dest"' EXIT
  git init -q "$dest"
  GIT_TERMINAL_PROMPT=0 git -C "$dest" -c credential.helper= fetch -q --depth=1 --no-tags https://github.com/NousResearch/hermes-agent.git "$rev"
  git -C "$dest" checkout -q --detach "$rev"
  [ "$(git -C "$dest" rev-parse HEAD)" = "$rev" ]
  uv sync --project "$dest" --frozen --extra acp --extra mcp --python 3.14.11 --no-dev
  printf '%s\n' "$rev" > "$dest/.anybot-revision"
fi
[ -x "$dest/.venv/bin/hermes-acp" ] && [ "$(cat "$dest/.anybot-revision")" = "$rev" ] &&
  [ "$(git -C "$dest" rev-parse HEAD)" = "$rev" ] && git -C "$dest" diff --quiet HEAD -- ||
  { echo 'Incomplete or modified Posse Hermes installation.' >&2; exit 1; }
uv pip check --python "$dest/.venv/bin/python"
"$dest/.venv/bin/python" -I -B - <<'PYTHON'
import importlib.metadata as md
import json, re, sys
from pathlib import Path
expected = json.loads(Path("deploy/hermes-packages.json").read_text())
actual = sorted((re.sub(r"[-_.]+", "-", p.name.lower()), p.version) for p in md.distributions())
if sys.version_info[:3] != (3, 14, 11) or actual != sorted(expected.items()):
    raise SystemExit("Unexpected Hermes interpreter or dependency versions")
PYTHON
trap - EXIT
