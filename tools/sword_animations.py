"""Redirect missing two-handed animations to existing clips in the local child rig."""

import hashlib
import re
import struct
from pathlib import Path

CHILD_SEQUENCE = "AS/Player_Child.root.asb.zs"
CHILD_SEQUENCE_SHA = "6280ab5148f9c0118c2f58fc1c3c6a0ccc1e03c790e41c8d8ce5cab6b541bb1e"
CHILD_ANIMATION_BANK = re.compile(r"Model/Player_Child_.*Animation\.anim\.bfres\.zs")


def _uint(data: bytes, offset: int) -> int:
    return struct.unpack_from("<I", data, offset)[0]


def _archive_members(archive: bytes):
    if archive[:4] != b"SARC":
        raise ValueError("Expected the game's Zstandard dictionary archive.")
    header = struct.unpack_from("<H", archive, 4)[0]
    data_start = _uint(archive, 12)
    header_size, count = struct.unpack_from("<HH", archive, header + 4)
    table = header + header_size
    for index in range(count):
        begin, end = struct.unpack_from("<II", archive, table + index * 16 + 8)
        yield archive[data_start + begin:data_start + end]


def _redirect_animations(sequence: bytes, child_clips: set[bytes]) -> bytes:
    if hashlib.sha256(sequence).hexdigest() != CHILD_SEQUENCE_SHA:
        raise ValueError("This child animation sequence has not been validated with Sword Mode.")
    if sequence[:8] != b"ASB \x1b\x04\x00\x00":
        raise ValueError("Expected ASB format 0x41b.")
    # ASB 0x41b element and Property<AsbString> layout: https://epd.zeldamods.org/wiki/ASB
    count, element_table = _uint(sequence, 0x14), _uint(sequence, 0x18)
    string_pool = _uint(sequence, 0x3c)
    names = {match[1]: match.start() for match in re.finditer(rb"([^\0]+)\0", sequence[string_pool:])}
    patched = bytearray(sequence)
    changes = 0
    for index in range(count):
        element = element_table + index * 0x24
        if struct.unpack_from("<H", sequence, element)[0] != 3:  # SkeletalAnimation
            continue
        parameters = _uint(sequence, element + 8)
        if _uint(sequence, parameters) & 0x80000000:  # Dynamic property, not a literal clip name.
            continue
        name_start = string_pool + _uint(sequence, parameters + 4)
        name = sequence[name_start:sequence.index(0, name_start)]
        if b"LSword" not in name or name in child_clips:
            continue
        substitute = name.replace(b"LSword", b"Sword")
        if substitute in child_clips and substitute in names:
            struct.pack_into("<I", patched, parameters + 4, names[substitute])
            changes += 1
    if not changes:
        raise ValueError("No compatible child sword animations were found.")
    return bytes(patched)


def prepare_child_animations(index: Path, destination: Path) -> None:
    try:
        from compression import zstd
    except ImportError as error:
        raise RuntimeError("Preparing the Sword Mode runtime requires Python 3.14 or later.") from error

    raw = index.read_bytes()
    if raw[:8] != b"LSRI\x01\x00\x00\x00":
        raise ValueError("Unknown Longshot RomFS index format.")
    path_size = _uint(raw, 0x38)
    table = (0x40 + path_size + 7) & ~7
    name_table = table + _uint(raw, 8) * 32
    package = Path(raw[0x40:0x40 + path_size].decode("utf-8"))
    entries = {}
    for offset, size, stored, name, length, codec, _ in struct.iter_unpack("<QQQIHBB", raw[table:name_table]):
        start = name_table + name
        path = raw[start:start + length].decode("utf-8")
        if path in {CHILD_SEQUENCE, "Pack/ZsDic.pack.zs"} or CHILD_ANIMATION_BANK.fullmatch(path):
            entries[path] = (offset, stored if codec else size, codec)

    with package.open("rb") as stream:
        def read(path):
            offset, length, codec = entries[path]
            stream.seek(offset)
            data = stream.read(length)
            return zstd.decompress(data) if codec else data

        dictionaries = {}
        for member in _archive_members(zstd.decompress(read("Pack/ZsDic.pack.zs"))):
            if member[:4] == b"\x37\xa4\x30\xec":
                dictionary = zstd.ZstdDict(member)
                dictionaries[dictionary.dict_id] = dictionary

        def decode(path):
            frame = read(path)
            dictionary = dictionaries.get(zstd.get_frame_info(frame).dictionary_id)
            return zstd.decompress(frame, zstd_dict=dictionary)

        child_clips = set()
        for path in entries:
            if CHILD_ANIMATION_BANK.fullmatch(path):
                child_clips.update(re.findall(rb"[A-Za-z0-9_]{5,}", decode(path)))
        result = _redirect_animations(decode(CHILD_SEQUENCE), child_clips)

    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_bytes(zstd.compress(result))
