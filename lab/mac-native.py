"""List actual native payloads for review, including binaries without extensions."""
import argparse
import hashlib
import json
import plistlib
import re
from pathlib import Path
import subprocess


TARGET = "15.0"


def minimum_version(output):
    match = re.search(r"\bminos\s+(\d+(?:\.\d+){1,2})|LC_VERSION_MIN_MACOSX\s+cmdsize \d+\s+version (\d+(?:\.\d+){1,2})", output)
    if not match:
        raise ValueError("Missing macOS deployment target")
    return match[1] or match[2]


def version(value):
    numbers = tuple(map(int, value.split(".")))
    return numbers + (0,) * (3 - len(numbers))


def inspect(root):
    components = []
    # Include fat Mach-O, ELF and Windows files so foreign prebuilds are visible.
    magic = {bytes.fromhex(value) for value in (
        "feedface", "cefaedfe", "feedfacf", "cffaedfe",
        "cafebabe", "bebafeca", "cafebabf", "bfbafeca", "7f454c46",
    )}
    for path in sorted(root.rglob("*")):
        if path.is_symlink() or not path.is_file():
            continue
        with path.open("rb") as stream:
            header = stream.read(4)
            if header not in magic and not header.startswith(b"MZ"):
                continue
            description = subprocess.check_output(
                ["/usr/bin/file", "-b", str(path)], text=True
            ).splitlines()[0]
            if not description.startswith(("Mach-O", "ELF ", "PE32")):
                continue
            digest = hashlib.sha256(header)
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(block)
        entry = dict(path=path.relative_to(root).as_posix(), sha256=digest.hexdigest(),
                     size=path.stat().st_size, format=description.split(",")[0])
        if description.startswith("Mach-O"):
            entry["architectures"] = subprocess.check_output(
                ["/usr/bin/lipo", "-archs", str(path)], text=True
            ).split()
            if "arm64" in entry["architectures"]:
                entry["minimumMacOS"] = minimum_version(subprocess.check_output(
                    ["/usr/bin/otool", "-arch", "arm64", "-l", str(path)], text=True
                ))
        components.append(entry)
    return components


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("app", type=Path, nargs="?", default=Path("build/current/Posse.app"))
    parser.add_argument("--check", action="store_true", help="Do not write an inventory file")
    args = parser.parse_args()
    root = args.app
    if not (root / "Contents/MacOS/launcher").is_file():
        raise SystemExit("Supply the packaged Mac application")
    info = plistlib.loads((root / "Contents/Info.plist").read_bytes())
    if info.get("LSMinimumSystemVersion") != TARGET:
        raise SystemExit("Expected LSMinimumSystemVersion " + TARGET)
    rows = inspect(root)
    if not any(row["path"] == "Contents/MacOS/launcher" for row in rows):
        raise SystemExit("Missing native launcher")
    report = Path("build/inventory/mac-native.json")
    if not args.check:
        report.parent.mkdir(parents=True, exist_ok=True)
        report.write_text(json.dumps(dict(components=rows), indent=2) + "\n")
    print(f"Inspected {len(rows)} native binaries")
    incompatible = [row for row in rows if "arm64" not in row.get("architectures", [])]
    for row in incompatible:
        print("Review architecture:", row["path"])
    too_new = [row for row in rows if "minimumMacOS" in row and version(row["minimumMacOS"]) > version(TARGET)]
    for row in too_new:
        print("Requires macOS", row["minimumMacOS"], row["path"])
    if incompatible or too_new:
        raise SystemExit(1)
