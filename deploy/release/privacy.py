"""Local release tree checks. Never print matched contents or user identifiers."""
import argparse
import gzip
import os
from pathlib import Path
import re
import tarfile


def check(root, source, paths=None):
    home = os.fsencode(Path.home())
    needles = [home + b"/", home.decode().encode("utf-16le") + b"/\0"]
    if source:
        needles += [b"/Us" + b"ers/", b"\\" * 2 + b"Us" + b"ers" + b"\\" * 2]
    overlap = max(map(len, needles))
    files = []
    for path in sorted(root.rglob("*") if paths is None else paths):
        name = path.relative_to(root).as_posix()
        if path.is_symlink():
            if (
                source
                or not path.resolve(strict=True).is_relative_to(root)
                or os.path.isabs(os.readlink(path))
            ):
                raise ValueError("Unexpected release link")
            continue
        if not source and path.name == "direct_url.json":
            raise ValueError(f"Private build metadata in application at {name}")
        if not source and path.suffix == ".pyc":
            stdlib = "Contents/Resources/python/lib/python3.12/"
            if not name.startswith(stdlib) or "site-packages" in path.parts:
                raise ValueError("Unexpected third-party bytecode")
            with path.open("rb") as f:
                if f.read(8)[4:] != bytes((3, 0, 0, 0)):
                    raise ValueError("Expected hash-checked standard library bytecode")
        if source and any(re.fullmatch(
            r"(?i)\.lab|\.git|\.env(?:\..*)?|\.npmrc|\.netrc|\.ssh|\.DS_Store|"
            r"node_modules|.*\.(?:key|pem|age|agekey|app|gguf|qcow2|p12|pfx|mobileprovision)|"
            r"auth\.json|credentials\.json|id_rsa|id_ed25519|\.pgpass", part
        ) for part in path.relative_to(root).parts):
            raise ValueError("Unexpected private or generated source file")
        if path.is_dir():
            continue
        if not path.is_file():
            raise ValueError("Unexpected release file type")
        with path.open("rb") as f:
            tail = b""
            while chunk := f.read(1024 * 1024):
                data = tail + chunk
                if any(n in data for n in needles):
                    raise ValueError(f"Local home path in release file {name}")
                tail = data[-overlap:]
        files.append(path)
    print("Checked", len(files), "files for local paths")
    return files


def archive(root, dest):
    files = check(root, True)
    # Construct headers from scratch. Never include uid, username, xattrs or host timestamps.
    with dest.open("xb") as out, gzip.GzipFile(filename="", fileobj=out, mode="wb", mtime=0) as zipped:
        with tarfile.open(fileobj=zipped, mode="w|") as tar:
            for path in files:
                entry = tarfile.TarInfo("Posse/" + path.relative_to(root).as_posix())
                entry.mode = 0o755 if path.stat().st_mode & 0o111 else 0o644
                entry.size = path.stat().st_size
                with path.open("rb") as f:
                    tar.addfile(entry, f)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("--archive", type=Path)
    args = parser.parse_args()
    root = args.root.resolve(strict=True)
    if args.archive:
        archive(root, args.archive)
    else:
        check(root, False)
