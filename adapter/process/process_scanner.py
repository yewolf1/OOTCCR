from __future__ import annotations

import hashlib
import json
import os
import re
from pathlib import Path

import psutil

from core.models import BuildFingerprint


class ProcessScanner:
    """Find Longshot game processes and identify their executable builds."""

    def __init__(self, config_path: Path) -> None:
        data = json.loads(config_path.read_text(encoding="utf-8"))
        self.candidates = {name.casefold() for name in data["candidates"]}

    def find_longshot(self) -> list[BuildFingerprint]:
        builds = []
        for process in psutil.process_iter(["name", "exe"]):
            try:
                name = (process.info["name"] or "").casefold()
                executable = process.info["exe"]
                if name not in self.candidates or not executable or not process.is_running():
                    continue
                build = self.inspect_executable(Path(executable).absolute(), pid=process.pid)
                if process.is_running():
                    builds.append(build)
            except (psutil.Error, OSError, ValueError):
                # Processes can exit or become inaccessible during enumeration.
                continue
        return builds

    def inspect_executable(self, path: Path, *, pid: int | None = None) -> BuildFingerprint:
        if path.name.casefold() not in self.candidates:
            raise ValueError(f"{path.name} is not a configured Longshot game executable")

        with path.open("rb") as executable:
            file_size = os.fstat(executable.fileno()).st_size
            digest = hashlib.file_digest(executable, "sha256").hexdigest()

        metadata = self._read_version_metadata(path.with_name("longshot_version.txt"))
        source = re.search(r"\(source ([a-f\d]{7,40})\)$", metadata.get("source", ""), re.IGNORECASE)
        return BuildFingerprint(
            pid=pid,
            exe_path=path,
            process_name=path.name,
            sha256_prefix=digest[:16],
            file_size=file_size,
            version=metadata.get("version") or None,
            source_commit=source[1].lower() if source else None,
            mods_api=metadata.get("mods_api") or None,
        )

    @staticmethod
    def _read_version_metadata(path: Path) -> dict[str, str]:
        try:
            contents = path.read_text(encoding="utf-8-sig")
        except (OSError, UnicodeError):
            return {}

        metadata = {}
        for line in contents.splitlines():
            key, separator, value = line.partition("=")
            if separator:
                metadata[key.strip()] = value.strip()
        return metadata
