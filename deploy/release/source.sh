#!/bin/bash
# Prepare a local review archive. No GitHub writes or repository visibility changes.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
[[ -z "$(git status --porcelain)" ]] || { echo 'Commit the reviewed source first.' >&2; exit 1; }
sha=$(git rev-parse --verify HEAD)
mkdir -p build/release
dest="$PWD/build/release/Posse-$sha.tar.gz"
work=$(mktemp -d "$PWD/build/release/.source-XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/Posse"
python3 -I deploy/release/scope.py --export "$sha" | tar -C "$work/Posse" -xf -
cd "$work/Posse"
[[ ! -e LICENSE ]] && cp deploy/release/LICENSE-2.0.txt LICENSE
[[ ! -e NOTICE ]] && cp deploy/release/NOTICE.template NOTICE
cmp LICENSE deploy/release/LICENSE-2.0.txt
# Only the licensed, history-free export has distribution wording.
python3 -I - <<'PYTHON'
from pathlib import Path
path = Path("README.md")
text = path.read_text()
for private, public in [
    ("**In private development.** We plan to open the repository under Apache 2.0 at public beta.",
     "**Source beta.** Posse is early. Many things still need work, so expect bugs and changes that break older setups. This preview is for one trusted owner on a private host."),
    ("The planned Apache 2.0 license", "The Apache 2.0 license"),
]:
    if text.count(private) == 1 and public not in text:
        text = text.replace(private, public)
    elif private in text or text.count(public) != 1:
        raise SystemExit("Review source beta wording before exporting")
path.write_text(text)
PYTHON
test -s public/third-party/bloub.txt
test -x posse
test -s NOTICE
cmp NOTICE deploy/release/NOTICE.template
printf '%s\n' "$sha" > SOURCE-COMMIT
python3 -I deploy/release/scope.py --tree .
cd ..
python3 -I Posse/deploy/release/privacy.py Posse --archive source.tar.gz
mv source.tar.gz "$dest"
shasum -a 256 "$dest"
