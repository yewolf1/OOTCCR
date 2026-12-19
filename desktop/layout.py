from __future__ import annotations

import json
from collections.abc import Callable
from typing import TYPE_CHECKING

import customtkinter as ctk

from core.definitions.inventory_definitions import ITEM_SLOTS
from desktop.widgets import Entry, ScrollableFrame
from twitch.reward_catalog import (
    AMMO_NAME_TO_SLOT, ITEM_TOGGLE_NAMES, QUEST_STATUS_NAMES,
    TELEPORT_REWARD_NAMES, UPGRADE_NAMES,
)

if TYPE_CHECKING:
    from desktop.main import DesktopWindow

PANEL = "#323232"
CARD = "#282828"
MUTED = "#b9c3cf"
GREEN = "#16a34a"
GREEN_HOVER = "#15803d"
RED = "#dc2626"
RED_HOVER = "#b91c1c"

TEMPORARY_ITEMS = sorted(ITEM_TOGGLE_NAMES)
TELEPORTS = [*TELEPORT_REWARD_NAMES, "random"]
EQUIPMENT_CHOICES = ["kokiri_tunic", "goron_tunic", "zora_tunic", "iron_boots", "hover_boots", "deku_shield", "hylian_shield", "mirror_shield"]
REWARD_TEST_CHOICES = {
    "heart_fill": ["full", "half", "quarter", "empty"],
    "heart_capacity": ["+1", "-1"],
    "magic_fill": ["full", "half", "empty"],
    "magic_capacity": ["normal", "double", "none", "nevermore"],
    "item_toggle": TEMPORARY_ITEMS,
    "ammo": [f"{name} {delta}" for name in AMMO_NAME_TO_SLOT for delta in ("+10", "-10")],
    "upgrade": [f"{verb} {name}" for name in UPGRADE_NAMES for verb in ("add", "remove")],
    "quest_status": [f"{verb} {name}" for name in QUEST_STATUS_NAMES for verb in ("add", "remove")],
    "teleport": TELEPORTS,
    "equipment_toggle": EQUIPMENT_CHOICES,
    "sword_mode": ["swordless", "kokiri", "ms", "biggoron"],
    "link_status": ["burn", "freeze", "shock"],
    "link_special_status": ["invisible on", "invisible off", "reverse on", "reverse off", "hyper enemies on", "hyper enemies off"],
    "special_spawn": ["bomb", "bomb_rain", "explosion", "cucco", "darklink", "random"],
}


def _heading(parent, text: str, size: int = 20) -> ctk.CTkLabel:
    return ctk.CTkLabel(parent, text=text, anchor="w", font=ctk.CTkFont(size=size, weight="bold"))


def _card(parent, title: str) -> ctk.CTkFrame:
    card = ctk.CTkFrame(parent, fg_color=CARD, corner_radius=16)
    card.pack(fill="x", expand=False, padx=14, pady=(0, 12))
    _heading(card, title).pack(fill="x", padx=16, pady=(10, 5))
    return card


def _action_buttons(window: DesktopWindow, parent, actions: tuple[tuple[str, Callable[[], None]], ...]) -> None:
    row = ctk.CTkFrame(parent, fg_color="transparent")
    row.pack(fill="x", pady=(5, 10))
    for column, (label, command) in enumerate(actions):
        row.grid_columnconfigure(column, weight=1, uniform="actions")
        button = ctk.CTkButton(row, text=window.tr(label), width=0, command=command)
        button.grid(row=0, column=column, padx=(0, 8) if column < len(actions) - 1 else 0, sticky="ew")
        window.effect_buttons.append(button)


def _button_row(window: DesktopWindow, parent, title: str, options: tuple[tuple[str, str], ...]) -> None:
    _action_buttons(window, parent, tuple(
        (label, lambda value=argument: window._run_manual(title, value)) for label, argument in options
    ))


def _picker(parent, heading: str, values: list[str], *, width: int = 250) -> ctk.CTkComboBox:
    _heading(parent, heading, 17).pack(fill="x", pady=(8, 3))
    selection = ctk.CTkComboBox(parent, values=values, state="readonly", width=width)
    selection.set(values[0])
    selection.pack(anchor="w", pady=(0, 5))
    return selection


def _selection(window: DesktopWindow, parent, heading: str, title: str, values: list[str], actions) -> None:
    options = {window.catalog_label(value): value for value in values}
    selection = _picker(parent, window.tr(heading), list(options))
    _action_buttons(window, parent, tuple(
        (label, lambda template=form: window._run_manual(title, template.format(options[selection.get()])))
        for label, form in actions
    ))


def _inventory_editor(window: DesktopWindow, parent) -> None:
    choices = {
        window.catalog_label(label): (slot, variant)
        for slot, item in ITEM_SLOTS.items() if slot < 18
        for variant, label in enumerate(item["choices"].values())
    }
    selection = _picker(parent, window.tr("Modifier l’inventaire"), list(choices))

    def edit(add: bool) -> None:
        name = selection.get()
        window._edit_inventory_item(name, *choices[name], add=add)

    _action_buttons(window, parent, (("Ajouter", lambda: edit(True)), ("Enlever", lambda: edit(False))))


def _build_teleport(window: DesktopWindow, parent) -> None:
    catalog_path = window.resources / "longshot_mod" / "src" / "teleport-destinations.json"
    catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    songs = {}
    regions = {}
    pool = []

    for spot in catalog:
        group, label, key = window.catalog_label(spot["group"]), window.catalog_label(spot["label"]), spot["key"]
        if "adult" not in spot:
            label += " " + window.tr("(enfant)")
        elif "child" not in spot:
            label += " " + window.tr("(adulte)")
        if spot.get("song"):
            songs[label] = key
        else:
            regions.setdefault(group, {})[label] = key
        if spot.get("random", True):
            pool.append(label if spot.get("song") else f"{group} · {label}")

    region = _picker(parent, window.tr("Zone"), list(regions), width=330)
    destination = _picker(parent, window.tr("Point d’arrivée"), list(regions[region.get()]), width=330)

    def select_region(name: str) -> None:
        labels = list(regions[name])
        destination.configure(values=labels)
        destination.set(labels[0])

    def teleport_spot() -> None:
        label = destination.get()
        window._teleport_spot(f"{region.get()} · {label}", regions[region.get()][label])

    region.configure(command=select_region)
    _action_buttons(window, parent, (("Téléporter vers ce point", teleport_spot),))

    song = _picker(parent, window.tr("Chants de téléportation"), list(songs), width=330)
    _action_buttons(window, parent, (("Téléporter avec ce chant", lambda: window._run_manual("Teleport", songs[song.get()])),))
    _button_row(window, parent, "Teleport", (("Destination aléatoire", "random"),))
    _heading(parent, window.tr("Tirage aléatoire · {count} destinations selon l’âge", count=len(pool)), 17).pack(fill="x", pady=(8, 3))
    preview = ctk.CTkTextbox(parent, height=116, wrap="word")
    preview.insert("1.0", "\n".join(pool))
    preview.configure(state="disabled")
    preview.pack(fill="x", pady=(0, 10))


def build_layout(window: DesktopWindow) -> None:
    window.grid_columnconfigure(0, weight=1)
    window.grid_rowconfigure(1, weight=1)
    header = ctk.CTkFrame(window, fg_color=PANEL, corner_radius=18)
    header.grid(row=0, column=0, sticky="ew", padx=18, pady=(18, 12))
    header.grid_columnconfigure(0, weight=1)
    _heading(header, "OOT Chaotic Controller · Longshot", 27).grid(row=0, column=0, padx=20, pady=14, sticky="w")
    window.launch_button = ctk.CTkButton(header, text=window.tr("Longshot classique"), command=window._launch, width=130)
    window.launch_button.grid(row=0, column=1, padx=(8, 10), pady=12)
    window.randomizer_button = ctk.CTkButton(
        header, text="Randomizer", command=lambda: window._launch(randomizer=True), width=105,
    )
    window.randomizer_button.grid(row=0, column=2, padx=(0, 10), pady=12)
    heal = ctk.CTkButton(header, text=window.tr("Vie pleine"), width=112, command=lambda: window._run_manual("Heart Fill", "full"))
    heal.grid(row=0, column=3, padx=(0, 10), pady=12)
    window.effect_buttons.append(heal)
    ctk.CTkButton(header, text=window.tr("Configuration"), width=112, command=window._open_settings).grid(
        row=0, column=4, padx=(0, 18), pady=12,
    )

    body = ctk.CTkFrame(window, fg_color="transparent")
    body.grid(row=1, column=0, sticky="nsew", padx=18, pady=(0, 18))
    body.grid_columnconfigure(0, weight=1)
    body.grid_columnconfigure(1, minsize=333)
    body.grid_rowconfigure(0, weight=1)
    left = ctk.CTkFrame(body, fg_color=PANEL, corner_radius=18)
    left.grid(row=0, column=0, sticky="nsew", padx=(0, 14))
    right = ScrollableFrame(body, fg_color=PANEL, corner_radius=14, width=330)
    right.grid(row=0, column=1, sticky="nsew")
    _build_game(window, left)
    _build_twitch(window, right)


def _build_game(window: DesktopWindow, parent) -> None:
    tr = window.tr
    status = ctk.CTkFrame(parent, fg_color=CARD, corner_radius=16)
    status.pack(fill="x", padx=14, pady=14)
    status.grid_columnconfigure(1, weight=1)
    for row, (label, variable) in enumerate((("Statut", window.game_status), ("Version", window.game_version))):
        _heading(status, tr(label), 14).grid(row=row, column=0, sticky="w", padx=(14, 14), pady=(8, 0))
        ctk.CTkLabel(status, textvariable=variable, anchor="w", text_color=MUTED).grid(
            row=row, column=1, columnspan=2, sticky="ew", padx=(0, 14), pady=(8, 0),
        )
    _heading(status, tr("Exécutable"), 14).grid(row=2, column=0, sticky="w", padx=14, pady=9)
    Entry(status, textvariable=window.builder, state="readonly", width=10).grid(row=2, column=1, sticky="ew", pady=9)
    window.browse = ctk.CTkButton(status, text=tr("Parcourir…"), width=96, command=window._browse)
    window.browse.grid(row=2, column=2, padx=12, pady=9)
    _heading(status, "Message", 14).grid(row=3, column=0, sticky="nw", padx=14, pady=(0, 9))
    ctk.CTkLabel(status, textvariable=window.game_message, anchor="w", justify="left",
                 wraplength=390, text_color=MUTED).grid(
        row=3, column=1, columnspan=2, sticky="ew", padx=(0, 14), pady=(0, 9),
    )

    tabs = ctk.CTkTabview(parent, fg_color=CARD, corner_radius=16)
    window.game_tabs = tabs
    tabs.pack(fill="both", expand=True, padx=14, pady=(0, 14))
    window.game_tab_names = [tr(name) for name in ("Vie", "Rubis", "Objets", "Munitions", "Magie", "Carte", "Link", "Quête", "Journal")]
    for name in window.game_tab_names:
        tabs.add(name)

    def content(name: str, title: str) -> ctk.CTkFrame:
        page = ScrollableFrame(tabs.tab(tr(name)), fg_color="transparent")
        page.pack(fill="both", expand=True, padx=14, pady=(9, 6))
        _heading(page, tr(title), 23).pack(fill="x", pady=(8, 12))
        return page

    life = content("Vie", "Vie de Link")
    _button_row(window, life, "Heart Fill", (("Vie pleine", "full"), ("½ cœur", "half"), ("¼ de cœur", "quarter")))
    _button_row(window, life, "Kill Link", (("Vider la vie", ""),))
    _button_row(window, life, "Heart Give Permanent", (("Faire apparaître un réceptacle de cœur", ""),))
    _button_row(window, life, "Heart Capacity", (("+1 cœur · 60 s", "+1"), ("−1 cœur · 60 s", "-1")))
    _button_row(window, life, "Heart Remove Permanent", (("Retirer un cœur maximum", ""),))
    rupees = content("Rubis", "Rubis")
    _button_row(window, rupees, "Rupees -50", (("Retirer 50 rubis", ""),))
    _heading(rupees, tr("Montant à ajouter ou retirer (−999 à +999)"), 17).pack(fill="x", pady=(8, 3))
    amount = ctk.CTkEntry(rupees, width=250, placeholder_text=tr("Ex. +25 ou −10"))
    amount.pack(anchor="w", pady=(0, 5))
    _action_buttons(window, rupees, (("Appliquer", lambda: window._change_rupees(amount.get())),))
    items = content("Objets", "Inventaire et améliorations")
    _inventory_editor(window, items)
    _selection(window, items, "Retrait temporaire · 60 s", "Item Toggle", TEMPORARY_ITEMS, (("Retirer", "{}"),))
    upgrades = {**{window.catalog_label(key): value for key, value in UPGRADE_NAMES.items()},
                tr("Sac de bâtons"): "sticks", tr("Sac de noix"): "nuts"}
    upgrade = _picker(items, tr("Amélioration"), list(upgrades))

    def change_upgrade(add: bool) -> None:
        label = upgrade.get()
        window._change_upgrade(label, upgrades[label], add=add)

    _action_buttons(window, items, (("Augmenter", lambda: change_upgrade(True)), ("Diminuer", lambda: change_upgrade(False))))
    _selection(window, items, "Équipement", "Equipment", EQUIPMENT_CHOICES, (("Ajouter ou retirer · 120 s", "{}"),))
    _heading(items, tr("Épée"), 17).pack(fill="x", pady=(8, 0))
    _button_row(window, items, "Sword Mode", (("Sans épée", "swordless"), ("Kokiri", "kokiri"), ("Légende", "ms"), ("Biggoron", "biggoron")))
    ammo = content("Munitions", "Munitions")
    _selection(window, ammo, "Type de munition", "Ammo", list(AMMO_NAME_TO_SLOT), (("+10", "{} +10"), ("−10", "{} -10")))
    magic = content("Magie", "Jauge de magie")
    _heading(magic, tr("Quantité actuelle"), 17).pack(fill="x")
    _button_row(window, magic, "Magic Fill", (("Pleine", "full"), ("Moitié", "half"), ("Vide", "empty")))
    _heading(magic, tr("Capacité"), 17).pack(fill="x", pady=(12, 0))
    _button_row(window, magic, "Magic Capacity", (("Normale", "normal"), ("Double", "double")))
    _button_row(window, magic, "Magic Capacity", (("Désactiver 120 s", "none"), ("Désactiver", "nevermore")))
    maps = content("Carte", "Téléportation")
    _build_teleport(window, maps)
    link = content("Link", "Effets sur Link")
    _button_row(window, link, "Unequip all slots", (("Déséquiper l’épée, le masque et les bottes · 10 s", ""),))
    _button_row(window, link, "Link Status", (("Brûlure", "burn"), ("Gel", "freeze"), ("Électrocution", "shock")))
    _button_row(window, link, "Link Special Status", (("Invisible", "invisible on"), ("Visible", "invisible off")))
    _button_row(window, link, "Link Special Status", (("Inverser les déplacements", "reverse on"), ("Rétablir", "reverse off")))
    _button_row(window, link, "Link Special Status", (("Accélérer les ennemis", "hyper enemies on"), ("Vitesse normale", "hyper enemies off")))
    _heading(link, tr("Apparitions"), 17).pack(fill="x", pady=(12, 0))
    _button_row(window, link, "Special Spawn", (
        ("Bombe allumée", "bomb"), ("Pluie de bombes", "bomb_rain"), ("Explosion", "explosion"),
    ))
    _button_row(window, link, "Special Spawn", (("Nuée de cocottes", "cucco"), ("Dark Link", "darklink")))
    _selection(window, link, "Ennemi", "Special Spawn", [*window.enemy_names(), "random"], (("Faire apparaître", "{}"),))
    quest = content("Quête", "Objets de quête")
    _selection(window, quest, "Objet ou chant", "Quest Status", list(QUEST_STATUS_NAMES), (("Ajouter", "add {}"), ("Retirer", "remove {}")))

    journal = tabs.tab(tr("Journal"))
    window.journal = ctk.CTkTextbox(journal, wrap="word", fg_color="#222222", state="disabled", corner_radius=12)
    window.journal.pack(fill="both", expand=True, padx=12, pady=(12, 10))


def _build_twitch(window: DesktopWindow, parent) -> None:
    tr = window.tr
    twitch = _card(parent, "Twitch")
    ctk.CTkLabel(twitch, textvariable=window.twitch_status, anchor="w", text_color=MUTED).pack(fill="x", padx=16)
    window.twitch_button = ctk.CTkButton(
        twitch, text=tr("Connecter Twitch"), fg_color=GREEN, hover_color=GREEN_HOVER, command=window._toggle_twitch,
    )
    window.twitch_button.pack(fill="x", padx=16, pady=(11, 5))
    window.import_button = ctk.CTkButton(
        twitch, text=tr("Importer les réglages OOTCC…"), fg_color="#475569", hover_color="#334155",
        command=window._import_settings,
    )
    window.import_button.pack(fill="x", padx=16, pady=(0, 12))

    last = _card(parent, tr("Dernière récompense"))
    ctk.CTkLabel(last, textvariable=window.last_redeem, justify="left", anchor="w", wraplength=250).pack(
        fill="x", padx=16, pady=(0, 10),
    )

    test = _card(parent, tr("Simuler une récompense"))
    window.reward_picker = ctk.CTkComboBox(test, state="readonly", command=window._select_reward)
    window.reward_picker.pack(fill="x", padx=16, pady=(0, 4))
    ctk.CTkLabel(test, textvariable=window.reward_help, anchor="w", justify="left",
                 wraplength=250, text_color=MUTED).pack(fill="x", padx=16, pady=(0, 3))
    window.reward_option = ctk.CTkComboBox(test, state="readonly", command=window.reward_input.set)
    window.reward_entry = Entry(test, textvariable=window.reward_input, placeholder_text=tr("Paramètre de la récompense"))
    window.reward_entry.pack(fill="x", padx=16, pady=3)
    window.test_button = ctk.CTkButton(test, text=tr("Simuler"), command=window._test)
    window.test_button.pack(fill="x", padx=16, pady=(5, 3))
    ctk.CTkLabel(test, textvariable=window.test_status, anchor="w", justify="left",
                 wraplength=250, text_color=MUTED).pack(fill="x", padx=16, pady=(0, 8))
    window._refresh_reward_picker()
