"""Fetch the pinned MLX snapshots or verify a Mac bundle offline."""
import argparse
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
MODELS = json.loads((HERE / "models.json").read_text())
TOKENIZERS = json.loads((HERE / "tokenizers.json").read_text())


def digest(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"Expected regular runtime file {path.name}")
    sha = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(1024 * 1024):
            sha.update(chunk)
    return sha.hexdigest()


def verify_files(root, files, signed=False):
    for name, expected in files.items():
        path = root / name
        # Signing changes Mach-O bytes. The installer gate checks signatures.
        if signed and name.endswith(".so") and path.is_file() and not path.is_symlink():
            continue
        if digest(path) != expected["sha256"]:
            raise ValueError(f"Runtime digest mismatch for {name}")


def notices():
    lines = ["Local inference components", "", "Apache License 2.0 (see LICENSE-2.0.txt)", ""]
    for model in MODELS.values():
        lines.append("https://huggingface.co/" + model["repo"] + "/tree/" + model["revision"])
    lines += ["", TOKENIZERS["wheel"], TOKENIZERS["source"], ""]
    return {
        "NOTICE": (HERE.parent / "release/NOTICE.template").read_bytes(),
        "bloub.txt": (HERE.parents[1] / "public/third-party/bloub.txt").read_bytes(),
        "local-inference.txt": "\n".join(lines).encode(),
        "LICENSE-2.0.txt": (HERE.parent / "release/LICENSE-2.0.txt").read_bytes(),
    }


def check(resources, stage):
    root = resources / "models"
    if root.is_symlink() or {p.name for p in root.iterdir()} != set(MODELS):
        raise ValueError("Unexpected local model inventory")
    for key, model in MODELS.items():
        folder = root / key
        if folder.is_symlink() or {p.name for p in folder.iterdir()} != set(model["files"]):
            raise ValueError(f"Unexpected model files in {key}")
        verify_files(folder, model["files"])
    site = resources / ".lab/model/site-packages"
    verify_files(site, TOKENIZERS["files"], signed=not stage)
    folder = resources / "third-party"
    if stage:
        folder.mkdir()
    for name, content in notices().items():
        file = folder / name
        if stage:
            file.write_bytes(content)
        if file.is_symlink() or file.read_bytes() != content:
            raise ValueError("Missing or modified local inference notices")
    print("Verified both MLX snapshots, Tokenizers resources and local inference notices")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--stage", type=Path)
    mode.add_argument("--verify", type=Path)
    args = parser.parse_args()
    if args.stage or args.verify:
        check(args.stage or args.verify, args.stage is not None)
    else:
        from huggingface_hub import snapshot_download
        for model in MODELS.values():
            snapshot_download(
                repo_id=model["repo"], revision=model["revision"],
                token=False, allow_patterns=list(model["files"]),
            )
