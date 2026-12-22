#!/bin/bash
# Prepare new environments only. Never sync an existing developer environment.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ "$(uname -sm)" = "Darwin arm64" ]] || { echo "Use an Apple Silicon Mac." >&2; exit 1; }
case "${1:-}" in
  "") root=.lab ;;
  --separate) root=.lab/mac-python ;;
  *) echo "Use prepare-python.sh [--separate]" >&2; exit 2 ;;
esac
command -v uv >/dev/null || { echo "Install uv first." >&2; exit 1; }
dir="$root/model"
if [[ -e "$dir" || -L "$dir" ]]; then
  echo "$dir already exists. Use --separate or a fresh checkout." >&2
  exit 1
fi
mkdir -p "$root"
mkdir "$dir"
trap 'rm -rf -- "$dir"' EXIT
uv venv --python 3.12.16 "$dir"
MACOSX_DEPLOYMENT_TARGET=15.0 uv pip sync --require-hashes --only-binary :all: \
  --python "$dir/bin/python" deploy/mac/model.txt
uv pip check --python "$dir/bin/python"
trap - EXIT
echo "Prepared MLX under $root"
