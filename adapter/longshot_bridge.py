from __future__ import annotations

import json
import logging
import os
import subprocess
import time
from pathlib import Path
from threading import Lock, Thread
from uuid import uuid4

import psutil

from adapter.profile.profile_manager import ProfileManager
from adapter.longshot_hearts import StableHeartHost, STABLE, atomic_json
from desktop.files import builder_version, install_mod_revision


MOD_ID = "yewolf1/ootccr"
NATIVE_STABLE_DIR = "ootccr-sword-native"
LOG = logging.getLogger(__name__)


class LongshotBridge:
    def __init__(
        self, root: Path, builder: Path, profile_dir: Path | None = None, *, mod_dir: Path | None = None,
        use_native_sword: bool = True,
    ) -> None:
        builder = builder.resolve()
        self.profile_dir = profile_dir or builder.parents[2] / "profiles" / "default"
        self.builder = builder
        self.mod_dir = mod_dir or root / "longshot_mod"
        native = builder.parent / NATIVE_STABLE_DIR
        animations = native / "romfs" / "AS" / "Player_Child.root.asb.zs"
        if (use_native_sword and builder_version(builder) == STABLE and builder_version(native / "Longshot.exe") == STABLE
                and animations.is_file()
                and (native / "builds" / "default" / "longshot-game.exe").is_file()):
            self.builder = native / "Longshot.exe"
            self.mod_dir = install_mod_revision(self.mod_dir, self.mod_dir.parent, child_animations=animations)
        self.profiles = ProfileManager(root / "config" / "profiles.json")
        self._lock = Lock()

    def launch(self) -> int:
        return self.start().wait()

    def _ensure_profile_entry(self) -> None:
        path = self.profile_dir / "profile.json"
        try:
            profile = json.loads(path.read_text(encoding="utf-8-sig"))
        except FileNotFoundError:
            return
        mods = profile.setdefault("mods", [])
        if not any(mod.get("id") == MOD_ID for mod in mods):
            # Longshot only persists the player's grants for linked mods that already have an entry.
            # The dev link enables OOTCCR for this run, even though its regular profile entry is off.
            mods.append({"id": MOD_ID, "on": False})
            atomic_json(path, profile)

    def start(self, *, log=None, game_args=(), on_content_deferred=None) -> subprocess.Popen:
        env = {**os.environ, "HOS_MODS_WATCH": "0"}
        command = [self.builder, "--profile", self.profile_dir, "mod", "run", self.mod_dir]
        if game_args:
            command.extend(["--", *game_args])
        try:
            stable = json.loads(self.builder.with_name("version.json").read_text(encoding="utf-8-sig"))["version"] == STABLE
        except (OSError, ValueError, KeyError):
            stable = False
        if stable:
            self._ensure_profile_entry()
            env["HOS_CONTROL_MEM"] = "rw"
            sword_request = self.mod_dir / f".sword-{uuid4().hex}.request"
            env["OOTCCR_SWORD_REQUEST"] = str(sword_request.resolve())
        process = subprocess.Popen(
            command, env=env, creationflags=subprocess.CREATE_NO_WINDOW,
            stdout=subprocess.PIPE if stable else log,
            stderr=subprocess.STDOUT if stable or log is not None else None,
            text=stable, encoding="utf-8" if stable else None, errors="replace" if stable else None,
        )
        if stable:
            host = StableHeartHost(self.builder, self.profile_dir, self.mod_dir, process.pid,
                                  sword_request=sword_request)
            Thread(target=self._serve_stable_host, args=(process, host, log, on_content_deferred), daemon=False).start()
        return process

    @staticmethod
    def _serve_stable_host(process, host, log, on_content_deferred=None) -> None:
        try:
            with process.stdout:
                for line in process.stdout:
                    if log is not None and not log.closed:
                        try:
                            log.write(line)
                            log.flush()
                        except (OSError, ValueError):
                            log = None
                    try:
                        content_was_deferred = host.content_deferred
                        host.observe(line)
                        if on_content_deferred and host.content_deferred and not content_was_deferred:
                            on_content_deferred()
                    except (OSError, ValueError, RuntimeError, ImportError, subprocess.SubprocessError, psutil.Error) as error:
                        # Longshot can briefly stop answering its debugger during a load.
                        LOG.debug("Bridge Longshot : %s", error)
        finally:
            host.sword_request.unlink(missing_ok=True)

    def apply_effect(self, action: str, arguments: dict) -> dict:
        import msvcrt

        with self._lock, (self.mod_dir / "request.lock").open("a+b") as lock:
            try:
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError as error:
                raise RuntimeError("Une autre récompense est en cours de traitement.") from error
            return self._send_effect(action, arguments)

    def _send_effect(self, action: str, arguments: dict) -> dict:
        ready = next(
            (json.loads(line.removeprefix("OOTCCR_READY ")) for line in reversed(self._mod_logs())
             if line.startswith("OOTCCR_READY ")),
            None,
        )
        if not ready:
            raise RuntimeError("Le mod OOTCCR ne répond pas. Lance Longshot avec le mod OOTCCR.")
        if ready.get("protocol") != 14:
            raise RuntimeError("L’ancienne version du mod tourne encore. Relance Longshot depuis OOTCCR.")
        if not self.profiles.supports_mod_runtime(ready["longshot"], ready["api"]):
            raise RuntimeError(f"Version de Longshot non prise en charge : {ready['longshot']}.")

        request_id = uuid4().hex
        path = self.mod_dir / "request.json"
        temp = self.mod_dir / f".request-{request_id}.tmp"
        # Native travel can wait for play to resume and then load the map.
        timeout = 60 if action in {"teleport", "teleport_spot", "teleport_region"} else 8
        deadline = time.monotonic() + timeout
        try:
            temp.write_text(json.dumps({
                "id": request_id,
                "session": ready["session"],
                "expires_at": int((time.time() + 5) * 1000),
                "action": action,
                "arguments": arguments,
            }), encoding="utf-8")
            temp.replace(path)
            while time.monotonic() < deadline:
                try:
                    lines = self._mod_logs()
                except RuntimeError:
                    lines = []
                for line in reversed(lines):
                    if line.startswith("OOTCCR_RESULT "):
                        try:
                            result = json.loads(line.removeprefix("OOTCCR_RESULT "))
                        except json.JSONDecodeError:
                            continue
                        if result.get("id") == request_id:
                            return result
                time.sleep(0.25)
            return {"status": "unconfirmed"}
        finally:
            temp.unlink(missing_ok=True)
            try:
                path.unlink(missing_ok=True)
            except PermissionError:
                # The game's file reader may still have the request open. It expires on its own.
                pass

    def _mod_logs(self) -> list[str]:
        try:
            output = subprocess.run(
                [self.builder, "--profile", self.profile_dir, "--output", "json",
                 "mod", "log", MOD_ID, "--lines", "30"],
                capture_output=True, encoding="utf-8", timeout=3, check=True,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
        except (subprocess.SubprocessError, OSError) as error:
            raise RuntimeError("Le canal local du mod OOTCCR ne répond pas.") from error
        return [line["text"] for line in json.loads(output.stdout)["result"]["lines"]]
