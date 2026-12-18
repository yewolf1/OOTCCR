import argparse
import hashlib
import json
import shutil
import subprocess
from pathlib import Path

parser = argparse.ArgumentParser(description="Build OOTCCR's native runtime from a local Longshot v4.1.0 Windows build.")
parser.add_argument("work", type=Path)
parser.add_argument("output", type=Path)
parser.add_argument("--stable", type=Path, help="Copy this stable version's runtime files into the output folder.")
args = parser.parse_args()
source = Path(__file__).resolve().parents[1] / "adapter/native/sword_mode.c"
GUEST_SHA = "f77dd8d6448b4204ae2be6c91872f6a3ca4ae64fc6566e7b3ed0c3b908d98ee2"
work = args.work.resolve(strict=True)
build = work / "build"
out = args.output.resolve()
commands = json.loads((build / "compile_commands.json").read_text())
entry, = (row for row in commands if Path(row["file"]).name == "nn_vi.c")
original = Path(entry["file"])
if (original.parents[1] / "VERSION").read_text().strip() != "v4.1.0":
    parser.error("Choose the compile cache from Longshot v4.1.0.")

guest = work / "image" / "image.bin"
with guest.open("rb") as stream:
    if hashlib.file_digest(stream, "sha256").hexdigest() != GUEST_SHA:
        parser.error("The guest image does not match the v4.1.0 Sword Mode bridge.")
stable = args.stable.resolve(strict=True) if args.stable else None
if stable:
    version = json.loads((stable / "version.json").read_text(encoding="utf-8-sig"))
    if version["version"] != "v4.1.0" or out == stable or out.exists():
        parser.error("Choose a new output directory and a Longshot v4.1.0 installation.")
    runtime = stable / "builds" / "default"
    with (runtime / "data" / "image.bin").open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != GUEST_SHA:
            parser.error("The installed game image does not match the v4.1.0 Sword Mode bridge.")
out.mkdir(parents=True, exist_ok=True)

command = entry["arguments"]
compiler, *flags = command
marker = "    game_phase_run(GAME_PHASE_ACQUIRE, acquired++);"
code = original.read_text()
assert code.count(marker) == 1
patched = out / "nn_vi.c"
patched.write_text(
    "static void ootccr_sword_frame(void);\n"
    + code.replace(marker, marker + "\n    ootccr_sword_frame();")
    + "\n" + source.read_text()
)
patched_object = out / "host_nn_vi.o"
subprocess.run(
    [compiler, *[
        str(patched) if value == entry["file"] else str(patched_object) if value == entry["output"] else value
        for value in flags
    ]],
    check=True,
)

objects = (build / "objs.rsp").read_text()
old_object = Path(entry["output"]).as_posix()
assert objects.count(old_object) == 1
rsp = out / "objs.rsp"
rsp.write_text(objects.replace(old_object, patched_object.as_posix()))
inputs = json.loads((build / "longshot-game.exe.linkkey").read_text())["inputs"]
archives = [path for path, _ in inputs if path.endswith(".a") and "/lib/" not in path.replace("\\", "/")]
archives.extend(path for path, _ in inputs if "ffmpeg" in path and path.endswith(".a"))
libraries = [
    "advapi32", "bcrypt", "c++", "dbghelp", "gdi32", "hid", "ole32", "oleaut32",
    "mfplat", "mfuuid", "ntdll", "setupapi", "shell32", "strmiids", "user32", "userenv",
    "version", "winhttp", "winmm", "winusb", "ws2_32",
]
subprocess.run([
    compiler, "--target=x86_64-w64-mingw32", "-fuse-ld=lld", "-mwindows", "-static", "-Wl,--stack,67108864",
    "-Wl,--gc-sections", "-Wl,--no-insert-timestamp",
    "-o", out / "longshot-game.exe", "@" + str(rsp),
    build / "longshot_manifest.res", work / "longshot_brand.res",
    "-Wl,--start-group", *archives, *("-l" + name for name in libraries), "-Wl,--end-group",
], check=True)

if stable:
    from sword_animations import CHILD_SEQUENCE, prepare_child_animations

    destination = out / "builds" / "default"
    shutil.copytree(runtime, destination, ignore=shutil.ignore_patterns(
        "longshot-game.exe", "user", "diagnostics", ".longshot-builder.lock", "saves-moved.txt",
    ))
    (out / "longshot-game.exe").replace(destination / "longshot-game.exe")
    prepare_child_animations(runtime / "data" / "longshot_romfs.idx", out / "romfs" / CHILD_SEQUENCE)
    for scratch in (patched, patched_object, patched_object.with_suffix(".d"), rsp):
        scratch.unlink(missing_ok=True)
    for name in ("version.json", "longshot_release.json", "Longshot.exe"):
        shutil.copy2(stable / name, out / name)
