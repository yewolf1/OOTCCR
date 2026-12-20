from __future__ import annotations

import argparse
import json
import sys
import time
from dataclasses import asdict
from pathlib import Path

from adapter.longshot_bridge import LongshotBridge
from adapter.process.process_scanner import ProcessScanner
from adapter.profile.profile_manager import ProfileManager
from twitch.config_store import DEFAULT_CONFIG, TwitchConfigStore
from twitch.effect_inputs import SUPPORTED_ACTIONS, effect_arguments
from twitch.input_matching import normalize_input
from twitch.reward_catalog import REWARD_UI_HELP

ROOT = Path(__file__).resolve().parent


def describe_redeem(rewards: dict, title: str, user_input: str, viewer: str = "") -> dict:
    reward = rewards.get(title)
    if not reward:
        return {"title": title, "status": "unknown_reward"}

    return {
        "title": title,
        "viewer": viewer,
        "input": user_input,
        "normalized_input": normalize_input(user_input),
        "reward": reward,
        "status": "received_only",
    }


def detect(executable: Path | None) -> int:
    scanner = ProcessScanner(ROOT / "config" / "process_names.json")
    profiles = ProfileManager(ROOT / "config" / "profiles.json")
    builds = [scanner.inspect_executable(executable.resolve(strict=True))] if executable else scanner.find_longshot()
    if not builds:
        print("Aucun processus Longshot détecté.", file=sys.stderr)
        return 1

    results = []
    for build in builds:
        profile = profiles.match(build)
        results.append({
            **asdict(build),
            "exe_path": str(build.exe_path),
            "profile": profile.name if profile else None,
            "implemented_effects": sorted(SUPPORTED_ACTIONS) if profile else [],
        })
    print(json.dumps(results, ensure_ascii=False, indent=2))
    return 0


def prepare_redeem(event: dict, bridge: LongshotBridge | None) -> tuple[dict, tuple[str, dict] | None]:
    if not bridge or event["status"] == "unknown_reward":
        return event, None
    reward = event["reward"]
    action = reward.get("action")
    if action not in SUPPORTED_ACTIONS:
        return {**event, "status": "unsupported"}, None
    try:
        arguments = effect_arguments(action, reward, event["input"])
    except ValueError as error:
        return {**event, "status": "invalid_input", "message": str(error)}, None
    return event, (action, arguments)


def apply_redeem(event: dict, bridge: LongshotBridge | None) -> dict:
    event, effect = prepare_redeem(event, bridge)
    if bridge is None or effect is None:
        return event
    return {**event, **apply_game_effect(bridge, *effect)}


async def apply_redeem_async(event: dict, bridge: LongshotBridge | None) -> dict:
    event, effect = prepare_redeem(event, bridge)
    if bridge is None or effect is None:
        return event
    try:
        return {**event, **await bridge.apply_effect_async(*effect)}
    except (RuntimeError, ValueError, OSError) as error:
        return {**event, "status": "unavailable", "message": str(error)}


def apply_game_effect(bridge: LongshotBridge, action: str, arguments: dict) -> dict:
    try:
        return bridge.apply_effect(action, arguments)
    except (RuntimeError, ValueError, OSError) as error:
        return {"status": "unavailable", "message": str(error)}


def listen(store: TwitchConfigStore, bridge: LongshotBridge | None = None) -> int:
    from twitch.client import TwitchBridgeClient

    config = store.ensure_config()
    for key in ("client_id", "client_secret"):
        if (config.get(key) or "").strip() in {"", DEFAULT_CONFIG[key]}:
            print(f"Renseigne {key} dans {store.config_path}.", file=sys.stderr)
            return 2

    async def on_redeem(title: str, user_input: str, viewer: str) -> None:
        event = describe_redeem(config["rewards"], title, user_input, viewer)
        print(json.dumps(await apply_redeem_async(event, bridge), ensure_ascii=False), flush=True)

    error = False

    def on_status(message: str) -> None:
        nonlocal error
        error = error or message.startswith("Error:")
        print(message, file=sys.stderr, flush=True)

    client = TwitchBridgeClient(
        config_loader=lambda: config,
        tokens_loader=store.load_tokens,
        tokens_saver=store.save_tokens,
        on_redeem=on_redeem,
        on_status=on_status,
    )
    client.connect()
    try:
        while client.is_running:
            time.sleep(0.2)
    except KeyboardInterrupt:
        client.disconnect()
        client.wait(timeout=3)
    return 1 if error else 0


def main() -> int:
    parser = argparse.ArgumentParser(description="OOTCCR pour Longshot")
    commands = parser.add_subparsers(dest="command")
    detection = commands.add_parser("detect", help="Identifier les processus Longshot en cours")
    detection.add_argument("--exe", type=Path, help="Identifier un exécutable sur disque")
    commands.add_parser("rewards", help="Afficher les déclencheurs Twitch hérités d'OOTCC")
    preview = commands.add_parser("preview", help="Simuler la réception d'une récompense")
    preview.add_argument("title")
    preview.add_argument("user_input", nargs="?", default="")
    listener = commands.add_parser("listen", help="Recevoir les récompenses Twitch")
    listener.add_argument("--builder", type=Path, help="Longshot.exe du dossier de la version")
    launcher = commands.add_parser("launch", help="Démarrer Longshot avec le mod OOTCCR")
    launcher.add_argument("builder", type=Path)
    test = commands.add_parser("test-quarter-heart", help="Appliquer 1/4 heart sans dépenser de points Twitch")
    test.add_argument("builder", type=Path)
    for command in (listener, launcher, test):
        command.add_argument("--profile", type=Path, help="Dossier du profil du launcher Longshot")
    args = parser.parse_args()

    try:
        if args.command in (None, "detect"):
            return detect(getattr(args, "exe", None))

        store = TwitchConfigStore(str(ROOT))
        builder = getattr(args, "builder", None)
        bridge = LongshotBridge(ROOT, builder, args.profile) if builder else None
        if args.command == "launch":
            return bridge.launch()
        if args.command == "listen":
            return listen(store, bridge)

        rewards = store.load_config()["rewards"]
        if args.command == "test-quarter-heart":
            event = apply_redeem(describe_redeem(DEFAULT_CONFIG["rewards"], "1/4 heart", ""), bridge)
            print(json.dumps(event, ensure_ascii=False, indent=2))
            return int(event["status"] not in {"applied", "already_applied"})
        if args.command == "rewards":
            for title, reward in rewards.items():
                help_text = REWARD_UI_HELP.get(title, "")
                print(f"{title} [{reward['action']}] {help_text}".rstrip())
            return 0

        event = describe_redeem(rewards, args.title, args.user_input)
        print(json.dumps(event, ensure_ascii=False, indent=2))
        return int(event["status"] == "unknown_reward")
    except (OSError, ValueError) as error:
        print(str(error), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
