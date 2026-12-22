"""Stage pinned Mac command-line tools without running programs from the cache."""
import argparse
import base64
import hashlib
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile

NOTICES = Path(__file__).resolve().parents[1] / "release/notices"
NODE = "node-v22.23.4-darwin-arm64"
CODEX = "0.179.0-darwin-arm64"
CODEX_MEMBER = "package/vendor/aarch64-apple-darwin/bin/codex"
NODE_ARCHIVE = "037650d0839f457747396f052073fb48333d31bf5abd3c98b74da20d89ebb1ad"
CODEX_ARCHIVE = base64.b64decode(
    "JOzMa/uSwC1HH4qnyNtWF9Mr5cwjF1ZEyC+JlahIja13aBw8K1rEKdSJhYSUddG2aprUwlaIPHAtjs8QSQjnMg=="
).hex()
FILES = {
    ".lab/providers/mcp-grafana": "2b447574fa1b8cbacc10eefe7a7615dc9bc4d0e596e2ae22c6aca00582b03b1c",
    ".lab/providers/LICENSE": "6ec12926d6478d895ccec681c3739c170a88773d6c54d0a57e46682ae6f0adc0",
    "bin/node": "2cc28a1880d0774616959f2210ee739bffa6ac695c887e8988a496a21271f6c0",
    "Node-LICENSE": "c738ae413cf561f174e34f6961f8ca458aae2369a73640dda6234c629b98bcc4",
    "third-party/Codex-LICENSE.txt": "d17f227e4df5da1600391338865ce0f3055211760a36688f816941d58232d8dc",
    "third-party/Codex-NOTICE.txt": "9d71575ecfd9a843fc1677b0efb08053c6ba9fd686a0de1a6f5382fd3c220915",
    "third-party/Ratatui-LICENSE.txt": "50eb43e8d742c9c61a9391e42b2184fce54dbd1893a1bb1c85b8c9ee217ab1f5",
}
LOCAL_CODEX = "dff4bebb18d09865a49a8175b4872cbeebeef752e60cdce0d061fa94ad5ab7bf"


def matches(path, expected):
    if path.is_symlink() or not path.is_file():
        return False
    digest = hashlib.sha512() if len(expected) == 128 else hashlib.sha256()
    with path.open("rb") as stream:
        while block := stream.read(1024 * 1024):
            digest.update(block)
    return digest.hexdigest() == expected


def archive(url, cache, digest):
    if cache.exists() or cache.is_symlink():
        if not matches(cache, digest):
            raise ValueError(f"Unexpected {cache}. Move it aside before retrying.")
        return cache
    cache.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=cache.parent) as temp:
        file = Path(temp, "download")
        subprocess.run(["curl", "-q", "-fsSL", "--proto", "=https", "--retry", "3",
                        "--retry-all-errors", "--connect-timeout", "20", "--speed-limit", "1024",
                        "--speed-time", "90", url, "-o", str(file)], check=True)
        if not matches(file, digest):
            raise ValueError(f"Download did not match the pinned digest for {cache.name}")
        file.replace(cache)
    return cache


def extract(path, members):
    with tarfile.open(path) as source:
        for name, destination in members.items():
            entry = source.getmember(name)
            if not entry.isfile():
                raise ValueError(f"Expected regular file {name}")
            with source.extractfile(entry) as src, destination.open("xb") as dest:
                shutil.copyfileobj(src, dest)


def stage(root):
    node = archive(f"https://nodejs.org/dist/v22.23.4/{NODE}.tar.xz",
                   Path(".lab/node-dist/node.tar.xz"), NODE_ARCHIVE)
    extract(node, {NODE + "/bin/node": root / "bin/node",
                   NODE + "/LICENSE": root / "Node-LICENSE"})
    local = shutil.which("codex")
    if local and matches(Path(local).resolve(), LOCAL_CODEX):
        shutil.copyfile(local, root / "bin/codex")
    else:
        cli = archive(f"https://registry.npmjs.org/@openai/codex/-/codex-{CODEX}.tgz",
                      Path(f".lab/native-tools/codex-{CODEX}.tgz"), CODEX_ARCHIVE)
        extract(cli, {CODEX_MEMBER: root / "bin/codex"})
    for name in ("bin/node", "bin/codex"):
        (root / name).chmod(0o755)
    for name in FILES:
        if name.startswith("third-party/"):
            shutil.copyfile(NOTICES / Path(name).name, root / name)


def verify(root, signed=False):
    for name, digest in FILES.items():
        path = root / name
        if signed and name in ("bin/node", ".lab/providers/mcp-grafana") and path.is_file() and not path.is_symlink():
            continue
        if not matches(path, digest):
            raise ValueError(f"Unexpected staged file {name}")
    codex = root / "bin/codex"
    if codex.is_symlink() or not codex.is_file():
        raise ValueError("Missing native Codex executable")
    if not signed and not matches(codex, LOCAL_CODEX):
        raise ValueError("Unexpected Codex binary")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--stage", type=Path)
    mode.add_argument("--verify", type=Path)
    mode.add_argument("--signed", type=Path)
    args = parser.parse_args()
    if args.stage:
        stage(args.stage)
    verify(args.stage or args.verify or args.signed, bool(args.signed))
    print("Verified Mac tool notices" if args.signed else "Verified pinned Node, Codex, Grafana MCP and tool notices")
