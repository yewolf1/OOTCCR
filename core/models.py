from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class BuildFingerprint:
    pid: int | None
    exe_path: Path
    process_name: str
    sha256_prefix: str
    file_size: int
    version: str | None
    source_commit: str | None
    mods_api: str | None
