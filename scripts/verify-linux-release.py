#!/usr/bin/env python3
"""Check the final customer archive, including file modes and exclusion of local data."""
import hashlib
import json
from pathlib import Path, PurePosixPath
import sys
import tarfile

path = Path(sys.argv[1])
digest = path.with_suffix(path.suffix + ".sha256").read_text().split()[0]
with path.open("rb") as handle:
    assert hashlib.file_digest(handle, "sha256").hexdigest() == digest
with tarfile.open(path, "r:gz") as archive:
    members = archive.getmembers()
    assert all(m.isfile() and not PurePosixPath(m.name).is_absolute() and ".." not in PurePosixPath(m.name).parts for m in members)
    prefixes = {PurePosixPath(m.name).parts[0] for m in members}
    assert len(prefixes) == 1
    prefix = prefixes.pop() + "/"
    files = {m.name[len(prefix):]: m for m in members}
    assert len(files) == len(members)
    for name in files:
        assert not any(p in {".local", ".tools", ".git", "node_modules", "target", "secrets", "__pycache__"} for p in PurePosixPath(name).parts)
        assert not PurePosixPath(name).name.startswith(".env")
    sums = archive.extractfile(prefix + "SHA256SUMS").read().decode().splitlines()
    assert len(sums) == len(files) - 1
    for line in sums:
        expected, name = line.split("  ", 1)
        assert hashlib.sha256(archive.extractfile(prefix + name).read()).hexdigest() == expected, name
    assert files["wcctl"].mode == 0o755
    assert files["postgres-init.sh"].mode == 0o755
    assert files["source/backend/mvnw"].mode == 0o755
    assert all(name in files for name in ("compose.yaml", "compose.build.yaml", "nginx-main.conf", "nginx.conf", "manage.py", "docs/operating-policy.md", "docs/capacity-planning.md"))
    metadata = json.loads(archive.extractfile(prefix + "release.json").read())
    assert metadata["imagesIncluded"] is False
    print(f"PASS release archive: {len(files)} files, checksums, executable modes, no local data/secrets, source-only metadata")
