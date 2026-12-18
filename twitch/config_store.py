from __future__ import annotations

import json
import os
from copy import deepcopy
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Any

from twitch.reward_catalog import DEFAULT_REWARD_CONFIG

DEFAULT_CONFIG: dict[str, Any] = {
    "channel_login": "your_twitch_channel",
    "client_id": "your_client_id",
    "client_secret": "your_client_secret",
    "scopes": ["CHANNEL_READ_REDEMPTIONS"],
    "rewards": DEFAULT_REWARD_CONFIG,
}


class TwitchConfigStore:
    def __init__(self, base_dir: str) -> None:
        self.config_dir = Path(base_dir) / "config"
        self.config_path = self.config_dir / "twitch_config.json"
        self.tokens_path = self.config_dir / "twitch_tokens.json"

    def _merge_config(self, config: dict[str, Any] | None = None) -> dict[str, Any]:
        source = config or {}
        merged = deepcopy(DEFAULT_CONFIG)
        merged.update(source)
        merged["rewards"] = {} if source.get("custom_reward_titles") else deepcopy(DEFAULT_REWARD_CONFIG)
        merged["rewards"].update({
            title: reward.copy() for title, reward in source.get("rewards", {}).items()
            if isinstance(reward, dict) and reward.get("action") != "clear_buttons"
        })
        for title, reward in merged["rewards"].items():
            if reward.get("action") == "magic_choice":
                merged["rewards"][title] = {**reward, "action": "magic_fill"}
        return merged

    def ensure_config(self) -> dict[str, Any]:
        self.config_dir.mkdir(parents=True, exist_ok=True)
        if not self.config_path.exists():
            merged = self._merge_config()
            self.config_path.write_text(
                json.dumps(merged, indent=2, ensure_ascii=False),
                encoding="utf-8",
            )
            return merged
        return self.load_config()

    def load_config(self) -> dict[str, Any]:
        try:
            raw = json.loads(self.config_path.read_text(encoding="utf-8-sig"))
        except FileNotFoundError:
            return self._merge_config()
        return self._merge_config(raw)

    def load_tokens(self) -> dict[str, Any] | None:
        if not self.tokens_path.exists():
            return None
        return json.loads(self.tokens_path.read_text(encoding="utf-8"))

    def save_config(self, config: dict[str, Any]) -> None:
        self.config_dir.mkdir(parents=True, exist_ok=True)
        contents = json.dumps(self._merge_config(config), indent=2, ensure_ascii=False)
        with NamedTemporaryFile(dir=self.config_dir, delete=False, mode="w", encoding="utf-8") as file:
            path = Path(file.name)
            file.write(contents)
        try:
            os.replace(path, self.config_path)
        finally:
            path.unlink(missing_ok=True)

    def save_tokens(self, tokens: dict[str, Any]) -> None:
        self.config_dir.mkdir(parents=True, exist_ok=True)
        self.tokens_path.write_text(
            json.dumps(tokens, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )

