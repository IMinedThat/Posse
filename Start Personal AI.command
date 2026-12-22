#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$PATH"
if [[ ! -x .lab/model/bin/python ]] || ! command -v codex >/dev/null; then
  echo 'Local setup is incomplete. See docs/build-mac.md.'
  exit 1
fi
if [[ -f .lab/app/open.html ]] && curl --silent --fail --max-time 2 http://127.0.0.1:4317/ >/dev/null; then
  open .lab/app/open.html
  exit
fi
npm run build
node --import tsx controller/main.ts &
controller=$!
trap 'kill -TERM "$controller" 2>/dev/null || true' EXIT
for attempt in {1..100}; do
  kill -0 "$controller" || exit 1
  if [[ -f .lab/app/open.html ]] && curl --silent --fail --max-time 1 http://127.0.0.1:4317/ >/dev/null; then
    open .lab/app/open.html
    echo 'Press Control-C to stop Posse.'
    wait "$controller"
    exit
  fi
  sleep 0.2
done
echo 'The local controller did not become ready.'
exit 1
