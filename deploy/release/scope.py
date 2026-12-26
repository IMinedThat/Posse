"""Select release paths and check the exported documentation and reviewed assets."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import runpy
import subprocess
from urllib.parse import unquote, urlsplit

ROOT = set("""
.dockerignore .gitignore CONTRIBUTING.md Dockerfile README.md ROADMAP.md SECURITY.md posse
compose.yaml index.html package-lock.json package.json tsconfig.json vite.config.ts
LICENSE NOTICE SOURCE-COMMIT
""".split()) | {"Start Personal AI Desktop.command", "Start Personal AI.command"}
DIRECTORIES = set(".github assets computers controller deploy lab mobile public src-tauri ui".split())
GUIDES = {"docs/" + name + ".md" for name in """
architecture beta-1 source-beta build-mac local-clients local-runtime milestones-23-25 mobile
release-operations security-licensing-review self-hosting
""".split()}
MEDIA = json.loads(Path(__file__).with_name("media.json").read_text())
REVIEWED = {}
for row in Path(__file__).with_name("reviewed-inputs.sha256").read_text().splitlines():
    digest, name = row.split("  ", 1)
    if not re.fullmatch("[0-9a-f]{64}", digest) or name in REVIEWED:
        raise ValueError("Invalid reviewed input checksum")
    REVIEWED[name] = digest
LINK = re.compile(r'''\]\(([^ )\n]+)|(?:href|src)=["']([^"']+)["']''')


listed = Path(__file__).with_name("source-files.txt").read_text(encoding="utf-8").splitlines()
SOURCES = set(listed)
if listed != sorted(SOURCES) or any(
    name.partition("/")[0] not in DIRECTORIES or name in MEDIA for name in listed
):
    raise ValueError("Expected sorted, unique source paths separate from reviewed media")
GENERATED = {"LICENSE", "NOTICE", "SOURCE-COMMIT"}


def allowed(name):
    return name in ROOT or name in GUIDES or name in MEDIA or name in SOURCES


def require_sources(names):
    missing = (GUIDES | set(MEDIA) | SOURCES | (ROOT - GENERATED)) - names
    if missing:
        raise ValueError("Missing release files: " + ", ".join(sorted(missing)))


def git_paths(revision):
    entries = subprocess.check_output(
        ["git", "ls-tree", "-r", "-z", revision]
    ).decode().split("\0")[:-1]
    result = {}
    for entry in entries:
        metadata, name = entry.split("\t", 1)
        result[name] = metadata.split()[0]
    return result


def selection(entries):
    selected = []
    for name, mode in entries.items():
        if not allowed(name):
            if name.partition("/")[0] in DIRECTORIES:
                raise ValueError("Review new source paths before export")
            continue
        if mode not in {"100644", "100755"}:
            raise ValueError("Expected regular Git source file")
        selected.append(name)
    require_sources(set(selected))
    return selected


def verify(root, names):
    if any(not allowed(name) for name in names):
        raise ValueError("Unexpected private or unreviewed path in distribution")
    require_sources(names)
    if not REVIEWED or not REVIEWED.keys() <= names:
        raise ValueError("Missing reviewed release inputs")
    for name in sorted(names):
        path = root / name
        if not path.is_file() or path.is_symlink():
            raise ValueError("Expected regular source file")
        data = path.read_bytes()
        if name in REVIEWED and hashlib.sha256(data).hexdigest() != REVIEWED[name]:
            raise ValueError("Review modified dependency or notice: " + name)
        if name in MEDIA:
            if hashlib.sha256(data).hexdigest() != MEDIA[name]:
                raise ValueError("Review modified release media: " + name)
            continue
        if b"\0" in data or path.suffix.lower() in {".svg", ".png", ".icns", ".mp4"}:
            raise ValueError("Review new binary or media before export")
        text = data.decode("utf-8")
        if path.suffix != ".md":
            continue
        for match in LINK.finditer(text):
            url = urlsplit(match[1] or match[2])
            if url.username is not None or url.password is not None:
                raise ValueError("Credential-bearing URL in " + name)
            if url.scheme in {"http", "https"} and url.hostname:
                continue
            if url.scheme or url.netloc:
                raise ValueError("Unexpected link scheme in " + name)
            target = path
            if url.path:
                target = (path.parent / unquote(url.path)).resolve()
                if not target.is_relative_to(root) or target.relative_to(root).as_posix() not in names:
                    raise ValueError("Missing or external local link in " + name)
            if url.fragment and target.suffix == ".md":
                headings = {
                    re.sub(r"[^\w -]", "", line.lstrip("# ").lower()).replace(" ", "-")
                    for line in target.read_text(encoding="utf-8").splitlines()
                    if line.startswith("#")
                }
                if unquote(url.fragment) not in headings:
                    raise ValueError("Missing linked heading in " + name)
    print(f"Checked {len(names)} release paths and {len(MEDIA)} reviewed media files")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--export", metavar="COMMIT")
    mode.add_argument("--tree", type=Path)
    mode.add_argument("--tracked", action="store_true")
    args = parser.parse_args()
    if args.export:
        selected = selection(git_paths(args.export))
        if not selected:
            raise ValueError("Empty source selection")
        subprocess.run(["git", "--literal-pathspecs", "archive", "--format=tar",
                        args.export, "--", *selected], check=True)
    elif args.tree:
        root = args.tree.resolve()
        verify(root, {f.relative_to(root).as_posix() for f in root.rglob("*") if f.is_symlink() or not f.is_dir()})
    else:
        root = Path.cwd()
        names = set(git_paths("HEAD"))
        verify(root, names)
        privacy = runpy.run_path(str(Path(__file__).with_name("privacy.py")))
        privacy["check"](root, True, [root / name for name in names])
