import json
from pathlib import Path

from desktop.files import builder_version


def randomizer_launch(local_data: Path, default_builder: Path) -> tuple[Path, Path]:
    install = local_data / "OnlineRandomizer" / "longshot"
    mods = install / "mods-randomizer"
    if not (mods / "Randomizer" / "romfs").is_dir():
        raise ValueError("Installe d’abord une seed Longshot dans Zelda Randomizer.")

    hint = install / "lanceur_home.txt"
    home = Path(hint.read_text(encoding="utf-8-sig").strip()) if hint.is_file() else default_builder.parents[2]
    for metadata in sorted((home / "profiles").glob("*/profile.json")):
        try:
            profile = json.loads(metadata.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError):
            continue
        if profile.get("name") != "Randomizer":
            continue
        version = profile.get("version")
        builder = home / "versions" / str(version) / "Longshot.exe" if version else default_builder
        chosen = install / "version_choisie.txt"
        if chosen.is_file():
            folder = Path(chosen.read_text(encoding="utf-8-sig").strip())
            if not folder.is_absolute():
                folder = home / folder
            for parent in (folder.parent.parent, folder.parent, folder):
                selected = parent / "Longshot.exe"
                if selected.is_file():
                    builder = selected
                    break
        if not builder_version(builder):
            raise ValueError("La version Longshot du profil Randomizer est introuvable.")
        if not (metadata.parent / "mods" / "Randomizer" / "romfs").is_dir():
            raise ValueError("Installe la seed dans le profil Longshot Randomizer depuis Zelda Randomizer.")
        return builder, metadata.parent
    raise ValueError("Lance une fois le .bat de Zelda Randomizer pour créer son profil Longshot.")
