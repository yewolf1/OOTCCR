"""Stable Longshot heart and equipment writes via the launched game's debugger."""
from __future__ import annotations

import json
import logging
import re
import struct
import subprocess
import time
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile

import psutil

from adapter.longshot_actor import actor_address

STABLE = "v4.1.0"
MAX_LIFE = 0xFBE01DA1
LIFE = 0x31AB5580
DATA_MANAGER = 0x84C9E180
EQUIPMENT_KEYS = (0xA95A3521, 0x59D9C7B3, 0xD107A85D)  # weapon, mask, boots
SWORDS = {"", "Weapon_Sword_Kokiri", "Weapon_Sword_Master", "Weapon_Sword_Biggoron",
          "Weapon_Sword_Giant"}
HOST_FILE = "heart-host.json"
LOG = logging.getLogger(__name__)


def atomic_json(path: Path, value: dict) -> None:
    with NamedTemporaryFile(dir=path.parent, delete=False, mode="w", encoding="utf-8") as file:
        temp = Path(file.name)
        json.dump(value, file)
    try:
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


class StableHeartHost:
    def __init__(self, builder: Path, profile: Path, mod_dir: Path, launcher_pid: int, *, sword_request: Path):
        self.builder = builder
        self.profile = profile
        self.launcher_pid = launcher_pid
        self.path = mod_dir / HOST_FILE
        self.session = None
        self.slots: dict[str, str] = {}
        self._save_hashes: dict[tuple[Path, int, int, int, int], str] = {}
        self.response = None
        self.equipment_response = None
        self.sword_request = sword_request
        self.sword_ready = False
        self.sword_response = None
        self.sword_pending = None
        self.sword_id = 0
        self.ready = False
        self.content_deferred = False

    def cli(self, *args):
        result = subprocess.run(
            [self.builder, "--profile", self.profile, "--output", "json", "mod", *args],
            capture_output=True, encoding="utf-8", creationflags=subprocess.CREATE_NO_WINDOW, timeout=3,
        )
        answer = json.loads(result.stdout)
        if not answer.get("ok"):
            raise ValueError(answer.get("error", {}).get("text", "Commande Longshot refusée."))
        return answer["result"]

    def publish(self):
        atomic_json(self.path, {
            "session": self.session, "seenAt": int(time.time() * 1000), "ready": self.ready,
            "slots": self.slots, "response": self.response,
            "equipmentResponse": self.equipment_response,
            "swordReady": self.sword_ready, "swordResponse": self.sword_response,
            "contentDeferred": self.content_deferred,
        })

    def save_generations(self) -> dict[str, str]:
        # A manual save can be exposed under a different slot number. Identify the
        # native payload, including its caption, instead of relying on seconds alone.
        rows = self.cli("slots")
        folders: dict[str, list[Path]] = {}
        for path in (self.profile / "saves" / "save").glob("*/slot_*/progress.sav"):
            slot = path.parent.name.removeprefix("slot_")
            folders.setdefault(slot, []).append(path)
        hashes = {}
        generations = {}
        for row in rows:
            folder = row["slot"]
            slot = str(int(folder))
            generations[slot] = f"slot:{slot}:{row['mtime']}"
            candidates = folders.get(folder.zfill(2), [])
            if len(candidates) != 1:
                continue
            progress = candidates[0]
            caption = progress.with_name("caption.sav")
            try:
                a, b = progress.stat(), caption.stat()
                key = (progress, a.st_mtime_ns, a.st_size, b.st_mtime_ns, b.st_size)
                if key not in self._save_hashes:
                    hashes[key] = sha256(progress.read_bytes() + caption.read_bytes()).hexdigest()
                else:
                    hashes[key] = self._save_hashes[key]
                generations[slot] = hashes[key]
            except OSError:
                continue
        self._save_hashes = hashes
        return generations

    def observe(self, line: str) -> None:
        if line.startswith("[hos host]") and "mods: yewolf1/ootccr: its content module is not run: it waits" in line:
            self.content_deferred = True
            return
        native = re.fullmatch(r"\[hos [^\]]+\] OOTCCR_SWORD_(READY 1|RESULT (\d+) ([01]))", line.strip())
        if native:
            if native[1] == "READY 1":
                self.sword_ready = True
            elif self.sword_pending and int(native[2]) == self.sword_pending[0]:
                self.sword_response = {"id": self.sword_pending[1], "applied": native[3] == "1"}
                self.sword_pending = None
                self.publish()
            return
        source, separator, message = line.partition("] mod runtime: yewolf1/ootccr: ")
        if not separator or not source.startswith("[hos ") or "]" in source:
            return
        if message.startswith("OOTCCR_READY "):
            payload = json.loads(message.removeprefix("OOTCCR_READY "))
            if payload.get("longshot") != STABLE or not payload.get("heartHost"):
                return
            if self.session != payload["session"]:
                self.session = payload["session"]
                self.response = None
                self.equipment_response = None
                self.sword_pending = None
                self.sword_response = None
                self.sword_request.unlink(missing_ok=True)
            self.slots = self.save_generations()
            # Resolving the actor here proves the image before accepting any write.
            if not self.ready and payload.get("mode") == "play":
                actor_address(self.launcher_pid)
                self.ready = True
            self.publish()
        elif self.ready and self.sword_ready and message.startswith("OOTCCR_SWORD_WRITE "):
            self.queue_sword(json.loads(message.removeprefix("OOTCCR_SWORD_WRITE ")))
        elif self.ready and message.startswith(("OOTCCR_HEART_WRITE ", "OOTCCR_EQUIPMENT_WRITE ")):
            kind, _, payload = message.partition(" ")
            request = json.loads(payload)
            equipment = kind == "OOTCCR_EQUIPMENT_WRITE"
            previous = self.equipment_response if equipment else self.response
            if request.get("session") != self.session or previous and request["id"] == previous["id"]:
                return
            applied = False
            try:
                (self.change_equipment if equipment else self.change)(request)
                applied = True
            except (OSError, ValueError, RuntimeError, subprocess.SubprocessError, psutil.Error) as error:
                LOG.warning("Bridge Longshot : %s", error)
            response = {"id": request["id"], "applied": applied}
            if equipment:
                self.equipment_response = response
            else:
                self.response = response
            self.publish()

    def queue_sword(self, request: dict) -> None:
        request_id = request.get("id")
        before, target = request.get("before"), request.get("target")
        expires = request.get("expiresAt")
        age = {"adult": 0, "child": 1}.get(request.get("age"))
        clock = int(time.time() * 1000)
        if (request.get("session") != self.session or not isinstance(request_id, str)
                or not isinstance(before, str) or before not in SWORDS
                or not isinstance(target, str) or target not in SWORDS or target == "Weapon_Sword_Giant"
                or type(expires) is not int or not clock < expires <= clock + 4500 or age is None):
            return
        if self.sword_pending and (self.sword_pending[1] == request_id or clock < self.sword_pending[2]):
            return
        if self.sword_response and self.sword_response["id"] == request_id:
            return
        actor_address(self.launcher_pid)
        self.sword_id += 1
        with NamedTemporaryFile(dir=self.sword_request.parent, delete=False, mode="w", encoding="ascii") as file:
            staged = Path(file.name)
            file.write(f"{self.sword_id} {expires} {age} {before or '-'} {target or '-'}\n")
        try:
            staged.replace(self.sword_request)
        finally:
            staged.unlink(missing_ok=True)
        self.sword_pending = (self.sword_id, request_id, expires)

    def read(self, address: int, size: int) -> bytes:
        payload = self.cli("mem", "read", hex(address), str(size), "--format", "hex")
        for field in ("data", "hex", "bytes", "value", "text", "values"):
            value = payload.get(field)
            if isinstance(value, str) and re.fullmatch(r"(?:[0-9a-fA-F]{2}\s*)+", value.strip()):
                raw = bytes.fromhex(value)
                if len(raw) == size:
                    return raw
        raise ValueError("Lecture mémoire Longshot incomplète.")

    def u32(self, address: int) -> int:
        return struct.unpack("<I", self.read(address, 4))[0]

    def pointer(self, address: int) -> int:
        value = struct.unpack("<Q", self.read(address, 8))[0]
        if not 0x80000000 <= value < 1 << 48 or value % 4:
            raise ValueError("Pointeur du jeu invalide.")
        return value

    def flag_rows(self, keys, offset: int, width: int) -> dict[int, int]:
        manager = self.pointer(self.pointer(DATA_MANAGER))
        count, array, lookup, lookup_count = struct.unpack("<I4xQQ4xI", self.read(manager + offset, 32))
        if not (0 < count < 500_000 and 0 < lookup_count < 1_000_000 and array >= 0x80000000 and lookup >= 0x80000000):
            raise ValueError("Table de données Longshot inconnue.")
        addresses = {}
        lookup_bytes = self.read(lookup, 8 * lookup_count) if lookup_count <= 8192 else None
        for key in keys:
            for collision in range(256):
                position = (key + collision) % lookup_count
                seen, row = (struct.unpack_from("<II", lookup_bytes, 8 * position) if lookup_bytes is not None
                             else struct.unpack("<II", self.read(lookup + 8 * position, 8)))
                if not seen:
                    break
                if seen == key and row < count:
                    addresses[key] = array + width * row
                    break
            if key not in addresses:
                raise ValueError("Champ introuvable dans les données du jeu.")
        return addresses

    def write(self, address: int, value: int) -> None:
        self.cli("mem", "write", hex(address), struct.pack("<I", value).hex())

    def change(self, request: dict) -> None:
        before, target = request["before"], request["target"]
        if any(type(value) is not int or value % 4 or not 4 <= value <= 80 for value in (before, target)):
            raise ValueError("Capacité de vie invalide.")
        actor = actor_address(self.launcher_pid)
        owner = self.pointer(self.pointer(actor + 0x270) + 0x2B8)
        life = self.pointer(owner + 0x1C10) + 8
        maximum = self.pointer(owner + 0x1C18) + 8
        flags = {key: row + 28 for key, row in self.flag_rows((MAX_LIFE, LIFE), 208, 40).items()}
        current = self.u32(life)
        if (len({life, maximum, *flags.values()}) != 4 or self.u32(maximum) != before
                or self.u32(flags[MAX_LIFE]) != before or not 1 <= current <= before):
            raise ValueError("La vie active de Link a changé ou sa disposition est inconnue.")
        if (int(time.time() * 1000) >= request["expiresAt"]
                or actor_address(self.launcher_pid) != actor):
            raise ValueError("La demande de capacité a expiré ou Link a changé de zone.")
        if current > target:
            self.write(life, target)
        self.write(maximum, target)
        # The next game frame can already have propagated these values itself.
        if actor_address(self.launcher_pid) == actor:
            if self.u32(flags[MAX_LIFE]) != target:
                self.write(flags[MAX_LIFE], target)
            if current > target and self.u32(flags[LIFE]) > target:
                self.write(flags[LIFE], target)

    def change_equipment(self, request: dict) -> None:
        before, target = request["before"], request["target"]
        if not (isinstance(before, list) and isinstance(target, list) and len(before) == len(target) == 3):
            raise ValueError("Emplacements d’équipement invalides.")
        for assignments in (before, target):
            for name, prefix in zip(assignments, ("Weapon_Sword_", "Armor_Child_Mask_", "Armor_Adult_")):
                if not isinstance(name, str) or name and (
                    not re.fullmatch(r"[A-Za-z0-9_]{1,63}", name) or not name.startswith(prefix)
                    or prefix == "Armor_Adult_" and not name.endswith("Boot")
                ):
                    raise ValueError("Nom d’équipement invalide.")
        actor = actor_address(self.launcher_pid)
        rows = self.flag_rows(EQUIPMENT_KEYS, 1552, 264)
        first, last = min(rows.values()), max(rows.values())
        if last - first > 54 * 264:
            raise ValueError("La disposition des emplacements d’équipement a changé.")
        block = self.read(first, last - first + 0x74 + 64)
        changes = []
        for key, old, new in zip(EQUIPMENT_KEYS, before, target):
            offset = rows[key] - first
            address = struct.unpack_from("<Q", block, offset + 0x68)[0]
            if address != rows[key] + 0x74:
                raise ValueError("Emplacement d’équipement introuvable dans les données du jeu.")
            raw = block[offset + 0x74:offset + 0x74 + 64]
            if raw.partition(b"\0")[0] != old.encode():
                raise ValueError("L’équipement de Link a changé.")
            if old != new:
                changes.append((address, raw, new.encode().ljust(64, b"\0")))
        if int(time.time() * 1000) >= request["expiresAt"] or actor_address(self.launcher_pid) != actor:
            raise ValueError("La demande d’équipement a expiré ou Link a changé de zone.")
        written = []
        try:
            for address, raw, value in changes:
                self.cli("mem", "write", hex(address), value.hex())
                written.append((address, raw, value))
        except (OSError, ValueError, subprocess.SubprocessError):
            if actor_address(self.launcher_pid) == actor:
                for address, raw, value in reversed(written):
                    if self.read(address, 64) == value:
                        self.cli("mem", "write", hex(address), raw.hex())
            raise
