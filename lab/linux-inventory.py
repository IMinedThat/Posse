"""Report package metadata only. Never copy repository URLs, environment or pip config."""
from importlib.metadata import distributions
from pathlib import Path
import json
import subprocess
import sys


def command(*args):
    return subprocess.check_output(args, text=True).strip()


def component(source, name, version, location, terms=None):
    item = {
        "type": "library", "name": name, "version": version,
        "bom-ref": f"{source}:{location}",
        "properties": [{"name": "posse:source", "value": source}],
    }
    if terms and len(terms) < 150 and "\n" not in terms:
        item["licenses"] = [{"license": {"name": terms}}]
    return item


def javascript(directory):
    for package in sorted(directory.iterdir()):
        if package.is_symlink() or not package.is_dir() or package.name.startswith("."):
            continue
        if package.name.startswith("@"):
            yield from javascript(package)
            continue
        meta = json.loads((package / "package.json").read_text())
        terms = meta.get("license")
        yield component("npm", meta["name"], meta["version"], str(package),
                        terms if isinstance(terms, str) else None)
        nested = package / "node_modules"
        if nested.is_dir() and not nested.is_symlink():
            yield from javascript(nested)


def installed():
    yield component("runtime", "node", command("node", "--version"), "node")
    yield component("runtime", "cpython", sys.version.split()[0], "python")
    for row in command("dpkg-query", "-W", "-f=${db:Status-Status}\\t${binary:Package}\\t${Version}\\n").splitlines():
        status, name, version = row.split("\t")
        if status == "installed":
            yield component("deb", name, version, name)
    revision = Path("controller/hermes-revision").read_text().strip()
    prefixes = [Path("/app/.lab/env"), Path("/opt/runtime")]
    engines = Path("/opt/anybot/engines")
    # Only the full image includes Hermes. Report nothing else found there as normal.
    if engines.exists():
        engine = engines / ("hermes-" + revision)
        if [p.name for p in engines.iterdir()] != [engine.name] or \
                (engine / ".anybot-revision").read_text().strip() != revision:
            raise ValueError("Unexpected Hermes revision")
        hermes = engine / ".venv"
        version = command(str(hermes / "bin/python"), "-I", "-B", "--version").split()[1]
        yield component("runtime", "cpython", version, "hermes-python")
        yield component("source", "hermes-agent", revision, "hermes")
        prefixes.append(hermes)
    for prefix in prefixes:
        for site in sorted(prefix.glob("lib/python*/site-packages")):
            for dist in distributions(path=[str(site)]):
                meta = dist.metadata
                name = meta["Name"]
                yield component("pypi", name, dist.version, f"{site}/{name}",
                                meta.get("License-Expression") or meta.get("License"))
    for directory in [Path("/app/node_modules"), Path("/usr/local/lib/node_modules")]:
        yield from javascript(directory)


if __name__ == "__main__":
    image, arch = sys.argv[1:]
    rows = sorted(installed(), key=lambda row: row["bom-ref"])
    if len({r["bom-ref"] for r in rows}) != len(rows):
        raise SystemExit("Duplicate component identity")
    for required in ("llama-cpp-python", "@openai/codex", "pg", "tesseract-ocr", "poppler-utils"):
        if not any(row["name"].lower().replace("_", "-") == required for row in rows):
            raise SystemExit(f"Missing controller dependency {required}")
    json.dump({
        "bomFormat": "CycloneDX", "specVersion": "1.6", "version": 1,
        "metadata": {"component": {
            "type": "container", "name": "posse-controller", "version": image,
            "properties": [{"name": "posse:architecture", "value": arch}],
        }},
        "components": rows,
    }, sys.stdout, indent=2)
    print()
