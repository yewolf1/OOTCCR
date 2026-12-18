from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

from core.models import BuildFingerprint


@dataclass(frozen=True)
class LongshotProfile:
    name: str
    process_name: str
    version: str
    source_commit: str
    mods_api: str


class ProfileManager:
    def __init__(self, profile_path: Path) -> None:
        data = json.loads(profile_path.read_text(encoding="utf-8"))
        self.profiles = tuple(LongshotProfile(**entry) for entry in data["profiles"])

    def match(self, fingerprint: BuildFingerprint) -> LongshotProfile | None:
        for profile in self.profiles:
            if (
                fingerprint.process_name.casefold() == profile.process_name.casefold()
                and fingerprint.version == profile.version
                and fingerprint.source_commit == profile.source_commit
                and fingerprint.mods_api == profile.mods_api
            ):
                return profile
        return None

    def supports_mod_runtime(self, version: str, api: str) -> bool:
        return any(
            profile.version.removeprefix("v") == version.removeprefix("v") and profile.mods_api == api
            for profile in self.profiles
        )
