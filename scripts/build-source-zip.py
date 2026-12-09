"""Build dist/source.zip for the public "Download source" link.

Only the files listed here are packed, so private working notes in the project
root cannot be published by accident. Run from any directory:
    py -3 scripts/build-source-zip.py
"""
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FILES = [".gitignore", "README.md", "DESIGN.md", "ASSET-PROVENANCE.md", "package.json"]
FOLDERS = ["dist", "scripts", "tests"]
SKIP = {"dist/source.zip"}

paths = [ROOT / name for name in FILES]
for folder in FOLDERS:
    paths += [p for p in sorted((ROOT / folder).rglob("*")) if p.is_file() and "__pycache__" not in p.parts]

target = ROOT / "dist" / "source.zip"
count = 0
with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
    for path in paths:
        name = path.relative_to(ROOT).as_posix()
        # dist/ is the served folder, so Markdown notes never belong in it.
        if name not in SKIP and not (name.startswith("dist/") and name.endswith(".md")):
            archive.write(path, name)
            count += 1
print(f"{target.name}: {count} files, {target.stat().st_size} bytes")
