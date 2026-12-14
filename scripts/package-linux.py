#!/usr/bin/env python3
"""Build a source installation archive from this checkout, including uncommitted code but no local data."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parent.parent
SKIP = {"target", "node_modules", "dist", ".git", ".local", ".tools", "__pycache__", ".idea", "ui-check-output"}


def entries():
    for path in (ROOT / "deploy/linux").rglob("*"):
        if path.is_file() and not any(p in SKIP for p in path.relative_to(ROOT).parts):
            yield path.relative_to(ROOT / "deploy/linux").as_posix(), path
    for directory in ("backend", "frontend"):
        for path in (ROOT / directory).rglob("*"):
            relative = path.relative_to(ROOT)
            if not path.is_file() or any(p in SKIP for p in relative.parts):
                continue
            if path.name.startswith(".env") or path.suffix in (".log", ".pid", ".tsbuildinfo", ".pyc"):
                continue
            if path.is_symlink():
                raise ValueError(f"Refusing symlink in release source: {relative}")
            yield "source/" + relative.as_posix(), path
    for filename in ("operating-policy.md", "linux-installation.md", "capacity-planning.md", "resource-studio.md"):
        yield "docs/" + filename, ROOT / "docs" / filename


def package(output):
    version = (ROOT / "deploy/linux/VERSION").read_text().strip()
    output.mkdir(parents=True, exist_ok=True)
    archive = output / f"wisechronicle-{version}-linux-amd64-source.tar.gz"
    if archive.exists():
        raise ValueError(f"Archive already exists: {archive}; choose a new output directory.")
    prefix = f"wisechronicle-{version}"
    content = {name: path.read_bytes().replace(b"\r\n", b"\n") if path.suffix in (".py", ".sh", ".yaml") or path.name in ("wcctl", "mvnw") else path.read_bytes()
               for name, path in entries()}
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    dirty = bool(subprocess.check_output(["git", "status", "--porcelain"], cwd=ROOT, text=True).strip())
    content["release.json"] = json.dumps({"version": version, "gitRevision": revision, "dirtyCheckout": dirty,
        "kind": "source", "platform": "linux/amd64", "imagesIncluded": False,
        "note": "Build on a Linux Docker host, then export-images for offline deployment."}, indent=2).encode()
    content["SHA256SUMS"] = "".join(f"{hashlib.sha256(data).hexdigest()}  {name}\n" for name, data in sorted(content.items())).encode()
    with open(archive, "wb") as destination, gzip.GzipFile(filename="", mode="wb", fileobj=destination, mtime=0) as zipped, tarfile.open(fileobj=zipped, mode="w") as tar:
        for name, data in sorted(content.items()):
            member = tarfile.TarInfo(prefix + "/" + name)
            member.size = len(data)
            member.mode = 0o755 if name.endswith(".sh") or Path(name).name in ("wcctl", "mvnw") else 0o644
            tar.addfile(member, io.BytesIO(data))
    with open(archive, "rb") as handle:
        checksum = hashlib.file_digest(handle, "sha256").hexdigest()
    archive.with_suffix(archive.suffix + ".sha256").write_text(f"{checksum}  {archive.name}\n")
    print(json.dumps({"archive": str(archive), "sha256": checksum, "files": len(content), "bytes": archive.stat().st_size, "imagesIncluded": False}, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / ".local/releases")
    package(parser.parse_args().output.resolve())
