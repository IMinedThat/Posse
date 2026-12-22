"""Compare a Linux image report with the checked-out Python requirements."""
import argparse
import json
from pathlib import Path
import re

LOCKS = Path(__file__).resolve().parents[1] / "deploy/linux"


def normalized(name):
    return re.sub(r"[-_.]+", "-", name).lower()


def requirements(path):
    expected = {}
    for line in path.read_text().splitlines():
        if not re.fullmatch(r"[a-z0-9-]+==[A-Za-z0-9.+-]+( --hash=sha256:[a-f0-9]{64})+", line):
            raise ValueError(f"Expected exact versions and SHA-256 hashes in {path.name}")
        name, version = line.split()[0].split("==")
        if name in expected:
            raise ValueError(f"Duplicate requirement in {path.name}")
        expected[name] = version
    if not expected:
        raise ValueError(f"Empty {path.name}")
    return expected


def check(rows):
    expected = requirements(LOCKS / "runtime.txt")
    bootstrap = requirements(LOCKS / "bootstrap.txt")
    build = requirements(LOCKS / "build.txt")
    if not {"ninja", "scikit-build-core"} <= build.keys():
        raise ValueError("Missing native build tool in Linux constraints")
    revision = (LOCKS.parents[1] / "controller/hermes-revision").read_text().strip()
    hermes = json.loads((LOCKS.parent / "hermes-packages.json").read_text())
    runtime, tools, engine = {}, {}, {}
    sources, interpreters = [], []
    versions = []
    for row in rows:
        identity = row["bom-ref"]
        name = normalized(row["name"])
        if identity == "runtime:python":
            versions.append(row["version"])
            continue
        if identity == "source:hermes":
            sources.append(row["version"])
            continue
        if identity == "runtime:hermes-python":
            interpreters.append(row["version"])
            continue
        if identity.startswith("pypi:/opt/anybot/engines/hermes-" + revision + "/.venv/"):
            group = engine
        elif identity.startswith("pypi:/app/.lab/env/"):
            group = runtime
        elif identity.startswith("pypi:/opt/runtime/") and name in bootstrap:
            group = tools
        else:
            continue
        if name in group:
            raise ValueError("Duplicate Python distribution in image")
        group[name] = row["version"]
    # The standard image has no Hermes at all. The full one has exactly the lock.
    absent = not (sources or interpreters or engine)
    if not absent and (sources != [revision] or interpreters != ["3.14.11"] or engine != hermes):
        raise ValueError("Unexpected Hermes source, Python version or installed environment")
    if versions != ["3.12.16"] or tools != bootstrap:
        raise ValueError("Unexpected Linux Python interpreter or bootstrap tool")
    changed = sorted(name for name in set(runtime) | set(expected)
                     if runtime.get(name) != expected.get(name))
    if changed:
        raise ValueError("Python runtime mismatch: " + ", ".join(changed))
    return len(runtime) + len(engine)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("inventory", type=Path)
    args = parser.parse_args()
    count = check(json.loads(args.inventory.read_text())["components"])
    print(f"Matched CPython, uv and {count} Linux Python distribution versions")
