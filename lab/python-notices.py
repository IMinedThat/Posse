"""Rehearse release gate failures without writing to the original app."""
from pathlib import Path
import runpy
import shutil
import sys
import tempfile
from unittest import TestCase

source = Path(sys.argv[1])
tool = runpy.run_path("deploy/mac/python-notices.py")
check = tool["check"]
test = TestCase()
with tempfile.TemporaryDirectory() as temp:
    root = Path(temp)
    evidence = tool["inventory"](source, False)["evidence"]
    paths = {Path(p) for p in evidence}
    for path in source.glob("**/site-packages/*.dist-info/METADATA"):
        paths.add(path.relative_to(source))
    model = Path(".lab/model/site-packages")
    for wheel in tool["WHEELS"].values():
        paths.update(model / name for name in wheel["files"])
    for path in paths:
        (root / path.parent).mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source / path, root / path)
    (root / "third-party").mkdir()
    check(root, True, False)
    check(root, False, False)
    check(root, False, True)
    output = root / "third-party/python-notices.txt"
    for phrase in ("https://pypi.org/project/tqdm/4.70.2/#files", "Susumu Yata", "Ilya Grebnov", "kernels-0.19.3", "sentencepiece-0.2.3"):
        test.assertIn(phrase, output.read_text())
    for file in (
        output,
        root / "python/lib/python3.12/LICENSE.txt",
        next((root / model).glob("*.dist-info/METADATA")),
        root / model / "kernels/__init__.py",
        root / model / "sentencepiece/__init__.py",
    ):
        original = file.read_bytes()
        if file.name == "METADATA":
            file.write_bytes(original.replace(b"\nVersion: ", b"\nVersion: 999.", 1))
        else:
            file.write_bytes(original + b"changed")
        with test.assertRaises(ValueError):
            check(root, False, False)
        file.write_bytes(original)
    (root / "python/lib/python3.12/LICENSE.txt").unlink()
    with test.assertRaises(ValueError):
        check(root, False, True)
    print("Altered notices, package version, wheel files and missing runtime license refused")
