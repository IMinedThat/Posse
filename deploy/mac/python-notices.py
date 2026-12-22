"""Verify the Python distributions shipped in the Mac bundle without importing them."""
import argparse
from email.parser import BytesHeaderParser
import hashlib
import json
from pathlib import Path
import re

HERE = Path(__file__).resolve().parent
WHEELS = json.loads((HERE / "python-wheels.json").read_text())
WHEELS["tokenizers"] = json.loads((HERE / "tokenizers.json").read_text())
NOTICE = re.compile(r"^(licen[cs]e|copying|copyright|notice)", re.I)


def regular(file):
    if file.is_symlink() or not file.is_file():
        raise ValueError(f"Expected regular Python resource {file.name}")
    return file.read_bytes()


def digest(file):
    return hashlib.sha256(regular(file)).hexdigest()


def normalized(name):
    return re.sub(r"[-_.]+", "-", name).lower()


def inventory(resources, signed):
    python = resources / "python/lib/python3.12"
    evidence = {"python/lib/python3.12/LICENSE.txt": digest(python / "LICENSE.txt")}
    packages = {}
    if (resources / ".lab/env").exists():
        raise ValueError("Legacy Hermes bundle present")
    for env in ["model", "python"]:
        root = (python if env == "python" else resources / ".lab" / env) / "site-packages"
        if root.is_symlink() or not root.is_dir():
            raise ValueError("Missing Python environment " + env)
        expected = ["pip==26.3.1"] if env == "python" else [line.split()[0] for line in (HERE / (env + ".txt")).read_text().splitlines()]
        found = []
        for folder in sorted(root.glob("*.dist-info")):
            if folder.is_symlink():
                raise ValueError("Unexpected linked metadata")
            meta = BytesHeaderParser().parsebytes(regular(folder / "METADATA"))
            name = normalized(meta["Name"])
            found.append(name + "==" + meta["Version"])
            if env == "model" and name in WHEELS:
                wheel = WHEELS[name]
                if wheel["version"] != meta["Version"]:
                    raise ValueError("Unreviewed Python distribution " + name)
                for path, entry in wheel["files"].items():
                    expected_hash = entry["sha256"]
                    file = root / path
                    if signed and path.endswith(".so") and file.is_file() and not file.is_symlink():
                        continue
                    if digest(file) != expected_hash:
                        raise ValueError("Wheel content mismatch " + path)
            elif not any(f.is_file() and NOTICE.match(f.name) for f in folder.rglob("*")):
                raise ValueError("Missing Python license for " + name)
        if sorted(found) != sorted(expected):
            raise ValueError("Unexpected package versions in " + env)
        packages[env] = sorted(found)
        for file in root.rglob("*"):
            if file.is_file() and NOTICE.match(file.name):
                evidence[file.relative_to(resources).as_posix()] = digest(file)
    return {"packages": packages, "evidence": evidence}


def check(resources, stage, signed):
    index = inventory(resources, signed)
    expected = json.loads((HERE / "python-terms.json").read_text())
    if index["evidence"] != expected:
        raise ValueError("Missing or modified Python license text")
    notes = HERE.parent / "release/notices"
    lines = ["Python distributions and notices", "", "License files are relative to Contents/Resources."]
    for env, packages in index["packages"].items():
        lines.extend(["", env, *packages])
    lines.extend(["", *sorted(expected), "", "Apache License 2.0 (see LICENSE-2.0.txt)"])
    tqdm, = (entry for entry in index["packages"]["model"] if entry.startswith("tqdm=="))
    lines.extend(["", "tqdm includes MPL-2.0 and MIT source in .lab/model/site-packages/tqdm.",
                  "Obtain the matching source distribution under its original terms at",
                  "https://pypi.org/project/tqdm/" + tqdm.split("==")[1] + "/#files"])
    for wheel in WHEELS.values():
        lines.extend(["", wheel["wheel"], "SHA-256 " + wheel["sha256"], wheel["source"]])
    lines.extend(["", WHEELS["sentencepiece"]["sourceArchive"],
                  "SHA-256 " + WHEELS["sentencepiece"]["sourceSha256"]])
    for name in ["darts-clone", "libsais"]:
        lines.extend(["", "SentencePiece / " + name, regular(notes / (name + ".txt")).decode()])
    output = resources / "third-party/python-notices.txt"
    data = "\n".join(lines).encode()
    if stage:
        with output.open("xb") as file:
            file.write(data)
    if regular(output) != data:
        raise ValueError("Missing or modified Python notice index")
    print("Verified", sum(map(len, index["packages"].values())), "Python distributions and", len(expected), "license files")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group(required=True)
    for name in ("stage", "verify", "signed"):
        mode.add_argument("--" + name, type=Path)
    args = parser.parse_args()
    check(args.stage or args.verify or args.signed, bool(args.stage), bool(args.signed))
