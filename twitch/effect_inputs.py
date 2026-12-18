from __future__ import annotations

import re
import unicodedata

from twitch.input_matching import compact_input, normalize_input, resolve_input
from twitch.reward_catalog import (
    AMMO_NAME_TO_SLOT, EQUIPMENT_TOGGLE_NAMES, ITEM_TOGGLE_NAMES, QUEST_STATUS_NAMES, SPECIAL_SPAWN_ENEMIES,
    TELEPORT_REWARD_NAMES, UPGRADE_NAMES,
)


MAGIC_FILL_ALIASES = {
    'max': 'full',
    'maximum': 'full',
    'vide': 'empty',
    'zero': 'empty',
    '0': 'empty',
}
MAGIC_CAPACITY_ALIASES = {
    "basic": "normal", "simple": "normal", "x2": "double", "no magic": "none",
    "no magie": "none", "never more": "nevermore", "forever none": "nevermore", "perma none": "nevermore",
}

HEART_FILL_ALIASES = {
    'max': 'full',
    'maximum': 'full',
    '1/4': 'quarter',
    'quarter heart': 'quarter',
    'quarter hearts': 'quarter',
    'vide': 'empty',
    'zero': 'empty',
    '0': 'empty',
}

AMMO_NAME_ALIASES = {
    'stick': 'sticks',
    'deku stick': 'sticks',
    'dekustick': 'sticks',
    'nut': 'nuts',
    'deku nut': 'nuts',
    'dekunut': 'nuts',
    'bomb': 'bombs',
    'arrow': 'arrows',
    'seed': 'seeds',
    'deku seed': 'seeds',
    'dekuseed': 'seeds',
    'bomb chu': 'bombchu',
    'bomb chus': 'bombchu',
    'bombchu': 'bombchu',
    'bombchus': 'bombchu',
}

QUEST_STATUS_ALIASES = {
    'forest medallion': 'forest',
    'fire medallion': 'fire',
    'water medallion': 'water',
    'spirit medallion': 'spirit',
    'shadow medallion': 'shadow',
    'light medallion': 'light',
    'minuet of forest': 'minuet',
    'bolero of fire': 'bolero',
    'serenade of water': 'serenade',
    'requiem of spirit': 'requiem',
    'nocturne of shadow': 'nocturne',
    'prelude of light': 'prelude',
    'zeldas lullaby': 'lullaby',
    'zeldas song': 'lullaby',
    'eponas song': 'epona',
    'sarias song': 'saria',
    'suns song': 'sun',
    'sun song': 'sun',
    'song of time': 'time',
    'song of storms': 'storms',
    'kokiri emerald': 'emerald',
    'goron ruby': 'ruby',
    'zora sapphire': 'sapphire',
    'stone of agony': 'agony',
    'gerudo card': 'gerudo',
}

ITEM_TOGGLE_ALIASES = {
    'stick': 'deku_stick',
    'sticks': 'deku_stick',
    'deku stick': 'deku_stick',
    'dekustick': 'deku_stick',
    'nut': 'deku_nut',
    'nuts': 'deku_nut',
    'deku nut': 'deku_nut',
    'dekunut': 'deku_nut',
    'bean': 'magic_beans',
    'beans': 'magic_beans',
    'magic bean': 'magic_beans',
    'magicbean': 'magic_beans',
    'hammer': 'megaton_hammer',
    'megatonhammer': 'megaton_hammer',
    'lens': 'lens_of_truth',
    'lens truth': 'lens_of_truth',
    'lenstruth': 'lens_of_truth',
    'firearrow': 'fire_arrow',
    'icearrow': 'ice_arrow',
    'lightarrow': 'light_arrow',
    'dins fire': 'dins_fire',
    'dinsfire': 'dins_fire',
    'farores wind': 'farores_wind',
    'faroreswind': 'farores_wind',
    'nayrus love': 'nayrus_love',
    'nayruslove': 'nayrus_love',
    'hook shot': 'hookshot',
    'hookshot': 'hookshot',
    'long shot': 'hookshot',
    'longshot': 'hookshot',
    'bomb chu': 'bombchu',
    'bombchu': 'bombchu',
    'bombchus': 'bombchu',
}

SUPPORTED_ACTIONS = frozenset({
    "quarter_heart", "kill_link", "rupees_delta", "heart_fill", "heart_give_permanent", "magic_fill",
    "heart_capacity", "heart_remove_permanent", "unequip_all_slots",
    "ammo", "item_toggle", "quest_status", "upgrade", "link_special_status", "special_spawn", "teleport",
    "magic_capacity", "equipment_toggle", "sword_mode", "link_status",
})

SWORD_MODES = dict.fromkeys(("swordless", "kokiri", "ms", "biggoron"))
SWORD_MODE_ALIASES = {"no sword": "swordless", "master": "ms", "master sword": "ms", "big goron": "biggoron"}

LINK_SPECIAL_CHOICES = dict.fromkeys((
    "invisible on", "invisible off", "reverse on", "reverse off", "hyper enemies on", "hyper enemies off",
))
LINK_SPECIAL_ALIASES = {
    "invis on": "invisible on", "invis off": "invisible off",
    "reverse controls on": "reverse on", "reverse controls off": "reverse off",
    "hyper on": "hyper enemies on", "hyper off": "hyper enemies off",
}
SPAWN_CHOICES = dict.fromkeys(("bomb", "bomb rain", "explosion", "cucco", "darklink", "random"))
SPAWN_ALIASES = {"bomb_rain": "bomb rain", "bombrain": "bomb rain", "dark link": "darklink", "link noir": "darklink"}


def _spawn_name(value: str) -> str:
    folded = unicodedata.normalize("NFKD", value.casefold().replace("œ", "oe"))
    return compact_input(folded)


SPAWN_ENEMY_INPUTS = {
    _spawn_name(name): key
    for key, entry in SPECIAL_SPAWN_ENEMIES.items()
    for name in (key, entry["label"], entry.get("label_en", entry["label"]))
}


TELEPORT_ALIASES = {
    "minuet of forest": "minuet", "forest": "minuet", "sacred forest meadow": "minuet", "meadow": "minuet",
    "bolero of fire": "bolero", "fire": "bolero", "death mountain crater": "bolero", "crater": "bolero",
    "serenade of water": "serenade", "water": "serenade", "lake hylia": "serenade", "lake": "serenade",
    "requiem of spirit": "requiem", "spirit": "requiem", "desert colossus": "requiem", "desert": "requiem",
    "nocturne of shadow": "nocturne", "shadow": "nocturne", "graveyard": "nocturne",
    "prelude of light": "prelude", "light": "prelude", "temple of time": "prelude", "tot": "prelude",
    "rand": "random",
}


def _choice(value: str, options: dict, aliases: dict, format_hint: str) -> str:
    matched = resolve_input(value, options, aliases)
    if matched is None:
        raise ValueError(f"Saisie attendue · {format_hint}")
    return matched


def effect_arguments(action: str, reward: dict, value: str) -> dict:
    if action == "heart_capacity":
        choices = dict.fromkeys(("+1", "-1"))
        aliases = {
            "+ 1": "+1", "plus1": "+1", "plus 1": "+1", "add1": "+1", "add 1": "+1",
            "- 1": "-1", "minus1": "-1", "minus 1": "-1", "remove1": "-1", "remove 1": "-1",
        }
        return {"choice": _choice(value, choices, aliases, "+1 ou -1")}
    if action == "rupees_delta":
        try:
            amount = int(reward.get("amount", 0))
        except (ValueError, TypeError) as error:
            raise ValueError("Le montant en rubis doit être un entier.") from error
        return {"amount": min(999, max(-999, amount))}
    if action == "heart_fill":
        options = dict.fromkeys(("full", "half", "quarter", "empty"))
        return {"choice": _choice(value, options, HEART_FILL_ALIASES, "full, half, quarter ou empty")}
    if action == "magic_fill":
        options = dict.fromkeys(("full", "half", "empty"))
        return {"choice": _choice(value, options, MAGIC_FILL_ALIASES, "full, half ou empty")}
    if action == "magic_capacity":
        options = dict.fromkeys(("normal", "double", "none", "nevermore"))
        return {"choice": _choice(value, options, MAGIC_CAPACITY_ALIASES, "normal, double, none ou nevermore")}
    if action == "equipment_toggle":
        return {"choice": _choice(value, EQUIPMENT_TOGGLE_NAMES, {}, "nom d’un équipement")}
    if action == "sword_mode":
        return {"choice": _choice(value, SWORD_MODES, SWORD_MODE_ALIASES, "swordless, kokiri, ms ou biggoron")}
    if action == "link_status":
        return {"choice": _choice(value, dict.fromkeys(("burn", "freeze", "shock")), {}, "burn, freeze ou shock")}
    if action == "item_toggle":
        name = _choice(value, ITEM_TOGGLE_NAMES, ITEM_TOGGLE_ALIASES, "nom d’un objet")
        return {"slot": ITEM_TOGGLE_NAMES[name]}
    if action == "link_special_status":
        choice = _choice(value, LINK_SPECIAL_CHOICES, LINK_SPECIAL_ALIASES, "invisible, reverse ou hyper enemies, suivi de on/off")
        name, toggle = choice.rsplit(" ", 1)
        return {"choice": name, "add": toggle == "on"}
    if action == "special_spawn":
        enemy = SPAWN_ENEMY_INPUTS.get(_spawn_name(value))
        if enemy is not None:
            return {"choice": enemy}
        return {"choice": _choice(
            value, SPAWN_CHOICES, SPAWN_ALIASES, "nom d’un ennemi, random, bomb, bomb rain, explosion, cucco ou darklink"
        )}
    if action == "teleport":
        options = {**TELEPORT_REWARD_NAMES, "random": None}
        return {"choice": _choice(value, options, TELEPORT_ALIASES, "minuet, bolero, serenade, requiem, nocturne, prelude ou random")}
    if action == "ammo":
        match = re.fullmatch(r"(.+?)\s*([+-])\s*10", value.strip())
        if not match:
            raise ValueError("Saisie attendue · <munition> +10 ou <munition> -10")
        name = _choice(match[1].strip(), AMMO_NAME_TO_SLOT, AMMO_NAME_ALIASES, "nom d’une munition")
        return {"name": name, "amount": 10 if match[2] == "+" else -10}
    if action in {"quest_status", "upgrade"}:
        parts = normalize_input(value).split(maxsplit=1)
        if len(parts) != 2:
            raise ValueError("Saisie attendue · add <nom> ou remove <nom>")
        verb = _choice(parts[0], {"add": None, "remove": None}, {}, "add ou remove")
        if action == "upgrade":
            name = _choice(parts[1], UPGRADE_NAMES, {}, "wallet, bomb_bag, quiver, bullet_bag, strength ou scale")
        else:
            name = _choice(parts[1], QUEST_STATUS_NAMES, QUEST_STATUS_ALIASES, "nom d’un objet de quête")
        return {"name": name, "add": verb == "add"}
    return {}
