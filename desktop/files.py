from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

from adapter.profile.profile_manager import ProfileManager


LOCAL_DATA = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")


def install_mod(resources: Path, data: Path) -> Path:
    return install_mod_revision(resources / "longshot_mod", data / "mods")


def install_mod_revision(source: Path, revisions: Path, *, child_animations: Path | None = None) -> Path:
    paths = [
        source / "mod.toml",
        source / "src" / "teleport-destinations.json",
        source / "src" / "special-spawn-enemies.json",
        *sorted((source / "src").glob("*.ts")),
    ]
    files = [(path.relative_to(source), path.read_bytes()) for path in paths]
    if child_animations is not None:
        files.append((Path("romfs/AS/Player_Child.root.asb.zs"), child_animations.read_bytes()))
    digest = hashlib.sha256()
    for name, contents in files:
        digest.update(name.as_posix().encode("utf-8") + b"\0" + contents + b"\0")
    revision = digest.hexdigest()[:16]
    folder = revisions / revision
    for name, contents in files:
        destination = folder / name
        if destination.is_file() and destination.read_bytes() == contents:
            continue
        destination.parent.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(dir=destination.parent, delete=False) as temp:
            temp.write(contents)
        try:
            os.replace(temp.name, destination)
        finally:
            Path(temp.name).unlink(missing_ok=True)
    return folder


def find_builder(resources: Path, local_data: Path = LOCAL_DATA) -> Path | None:
    data = local_data / "Longshot" / "data"
    profiles = ProfileManager(resources / "config" / "profiles.json")
    supported = {profile.version for profile in profiles.profiles}
    for metadata in sorted((data / "versions").glob("*/version.json"), reverse=True):
        builder = metadata.with_name("Longshot.exe")
        if builder_version(builder) in supported:
            return builder
    return None


def builder_version(builder: Path) -> str | None:
    if builder.name.casefold() != "longshot.exe" or not builder.is_file():
        return None
    try:
        return json.loads(builder.with_name("version.json").read_text(encoding="utf-8-sig"))["version"]
    except (OSError, ValueError, KeyError, TypeError):
        return None
