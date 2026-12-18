from pathlib import Path
from PyInstaller.utils.hooks import collect_data_files, collect_dynamic_libs

root = Path(SPECPATH)
data = [
    (str(root / name), str(Path(name).parent))
    for name in (
        "config/profiles.json",
        "config/process_names.json",
        "longshot_mod/mod.toml",
    )
]
data.append((str(root / "longshot_mod" / "src"), "longshot_mod/src"))
data.extend(collect_data_files("customtkinter"))

a = Analysis(
    [str(root / "desktop" / "main.py")],
    pathex=[str(root)],
    datas=data,
    binaries=collect_dynamic_libs("capstone"),
    runtime_hooks=[str(root / "desktop" / "windowed_streams.py")],
    excludes=["IPython", "numpy", "PIL", "pygame", "pytest"],
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz, a.scripts, a.binaries, a.datas, [],
    name="OOTCCR", console=False, upx=False,
)
