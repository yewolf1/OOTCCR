from __future__ import annotations

import json
import time
import tkinter as tk
from pathlib import Path
from queue import Empty, SimpleQueue
from threading import Thread
from tkinter import filedialog, messagebox

import customtkinter as ctk

from adapter.longshot_bridge import LongshotBridge
from app import ROOT, apply_game_effect, apply_redeem, apply_redeem_async, describe_redeem
from desktop.files import LOCAL_DATA, builder_version, find_builder, install_mod
from desktop.layout import GREEN, GREEN_HOVER, RED, RED_HOVER, REWARD_TEST_CHOICES, build_layout
from desktop.randomizer import randomizer_launch
from desktop.settings import SettingsWindow
from desktop.text import catalog_label, translate
from twitch.client import TwitchBridgeClient
from twitch.config_store import DEFAULT_CONFIG, TwitchConfigStore
from twitch.effect_inputs import SUPPORTED_ACTIONS
from twitch.reward_catalog import SPECIAL_SPAWN_ENEMIES


REWARD_HINTS = {
    "ammo": "<munition> +10 ou <munition> -10",
    "heart_fill": "full, half, quarter ou empty",
    "heart_capacity": "+1 ou -1 pendant 60 secondes",
    "magic_fill": "full, half ou empty",
    "magic_capacity": "normal, double, none ou nevermore",
    "item_toggle": "Nom d’un objet",
    "equipment_toggle": "Nom d’un équipement",
    "sword_mode": "swordless, kokiri, ms ou biggoron",
    "upgrade": "add <amélioration> ou remove <amélioration>",
    "quest_status": "add <nom> ou remove <nom>",
    "teleport": "minuet, bolero, serenade, requiem, nocturne, prelude ou random",
    "link_status": "burn, freeze ou shock",
    "link_special_status": "invisible on/off, reverse on/off ou hyper enemies on/off",
    "special_spawn": "Nom d’un ennemi, random, bomb, bomb_rain, explosion, cucco ou darklink",
}


class TranslatedStatus(tk.StringVar):
    def __init__(self, window, text: str):
        super().__init__(window)
        self.window = window
        self.show(text)

    def show(self, text: str, **values) -> None:
        self.text = text
        self.values = values
        self.refresh()

    def refresh(self) -> None:
        self.set(self.window.tr(self.text, **self.values))


class DesktopWindow(ctk.CTk):
    def __init__(self, resources: Path, data: Path) -> None:
        ctk.set_appearance_mode("dark")
        ctk.set_default_color_theme("blue")
        super().__init__(fg_color="#292929")
        self.title("OOTCCR")
        self.geometry("1240x780")
        self.minsize(970, 580)
        self.resources = resources
        self.data = data
        self.store = TwitchConfigStore(str(data))
        self.mod_dir = install_mod(resources, data)
        self.events = SimpleQueue()
        self.client: TwitchBridgeClient | None = None
        self.launching = False
        self.active_bridge: LongshotBridge | None = None
        self.testing = False
        self.pending_simulations = 0
        self.simulation_bridge: LongshotBridge | None = None
        self.settings_path = data / "desktop.json"
        self.twitch_config = self.store.load_config()
        self.settings_window: SettingsWindow | None = None
        self.last_event: dict | None = None
        try:
            settings = json.loads(self.settings_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            settings = {}
        self.settings = settings if isinstance(settings, dict) else {}
        self.language = "en" if self.settings.get("language") == "en" else "fr"
        path = self.settings.get("builder")
        builder = Path(path) if isinstance(path, str) and path else None
        if not builder or not builder_version(builder):
            builder = find_builder(resources)

        self.builder = tk.StringVar(value=str(builder or ""))
        self.game_status = TranslatedStatus(self, "Installation détectée" if builder else "Sélectionne Longshot.exe")
        self.game_version = tk.StringVar(value=(builder_version(builder) if builder else None) or "—")
        self.game_message = TranslatedStatus(self, "—")
        self.twitch_status = TranslatedStatus(self, "Déconnecté")
        self.last_redeem = TranslatedStatus(self, "Aucune récompense reçue")
        self.reward_input = tk.StringVar()
        self.reward_help = tk.StringVar()
        self.test_status = tk.StringVar()
        self.effect_buttons: list[ctk.CTkButton] = []
        self.client_id = tk.StringVar(value=self._credential("client_id"))
        self.client_secret = tk.StringVar(value=self._credential("client_secret"))
        build_layout(self)
        self._refresh_buttons()
        self.event_poll = self.after(100, self._drain_events)
        self.protocol("WM_DELETE_WINDOW", self._close)

    def tr(self, text: str, **values) -> str:
        return translate(self.language, text, **values)

    def catalog_label(self, text: str) -> str:
        return catalog_label(self.language, text)

    def enemy_names(self) -> list[str]:
        if self.language == "en":
            return [entry.get("label_en", entry["label"]) for entry in SPECIAL_SPAWN_ENEMIES.values()]
        return [entry["label"] for entry in SPECIAL_SPAWN_ENEMIES.values()]

    def _save_desktop_settings(self, **updates) -> None:
        settings = {**self.settings, **updates}
        self.settings_path.write_text(json.dumps(settings, ensure_ascii=False), encoding="utf-8")
        self.settings = settings

    def _set_language(self, language: str) -> bool:
        if language == self.language:
            return False
        try:
            self._save_desktop_settings(language=language)
        except OSError as error:
            messagebox.showerror(self.tr("Configuration"), str(error), parent=self.settings_window or self)
            return False

        page = self.game_tab_names.index(self.game_tabs.get())
        log = self.journal.get("1.0", "end-1c")
        selection, user_input = self.reward_picker.get(), self.reward_input.get()
        self.language = language
        for variable in (self.game_status, self.game_message, self.twitch_status, self.last_redeem):
            variable.refresh()
        if self.last_event:
            self._show_last_reward(self.last_event, self._reward_detail(self.last_event))
        for widget in self.grid_slaves():
            widget.destroy()
        self.effect_buttons.clear()
        build_layout(self)
        self.game_tabs.set(self.game_tab_names[page])
        if selection in self.twitch_config["rewards"]:
            self.reward_picker.set(selection)
            self._select_reward(selection)
            self.reward_input.set(user_input)
        if log:
            self.journal.configure(state="normal")
            self.journal.insert("1.0", log)
            self.journal.configure(state="disabled")
        self._refresh_buttons()
        return True

    def _open_settings(self) -> None:
        if self.settings_window is None:
            self.settings_window = SettingsWindow(self)
        self.settings_window.lift()
        self.settings_window.focus_set()

    def _save_settings_rewards(self, rewards: dict) -> None:
        config = {**self.twitch_config, "rewards": rewards, "custom_reward_titles": True}
        if not (self.client and self.client.is_running):
            config["client_id"] = self.client_id.get().strip() or DEFAULT_CONFIG["client_id"]
            config["client_secret"] = self.client_secret.get().strip() or DEFAULT_CONFIG["client_secret"]
        self._save_config(config)
        self._refresh_reward_picker()

    def _credential(self, key: str) -> str:
        value = self.twitch_config.get(key, "")
        return value if value != DEFAULT_CONFIG[key] else ""

    def _refresh_reward_picker(self) -> None:
        selected = self.reward_picker.get()
        titles = list(self.twitch_config["rewards"])
        self.reward_picker.configure(values=titles)
        title = selected if selected in titles else next(iter(titles), "")
        self.reward_picker.set(title)
        self._select_reward(title)

    def _select_reward(self, title: str) -> None:
        reward = self.twitch_config["rewards"].get(title, {})
        action = reward.get("action")
        self.reward_input.set("")
        self.test_status.set("")
        options = REWARD_TEST_CHOICES.get(action)
        if options:
            if action == "special_spawn":
                options = [*options, *self.enemy_names()]
            self.reward_option.configure(values=options)
            self.reward_option.set(self.tr("Choisir une option…"))
            self.reward_option.pack(fill="x", padx=16, pady=3, before=self.reward_entry)
        else:
            self.reward_option.pack_forget()
        self.reward_help.set(self._reward_hint(reward))

    def _reward_hint(self, reward: dict) -> str:
        action = reward.get("action")
        if action == "rupees_delta":
            return self.tr("Montant configuré · {amount} rubis.", amount=reward.get("amount", 0))
        if action in SUPPORTED_ACTIONS:
            return self.tr(REWARD_HINTS.get(action, "Aucun paramètre nécessaire."))
        return self.tr("Effet indisponible sur Longshot.")

    def _refresh_buttons(self) -> None:
        connected = bool(self.client and self.client.is_running)
        has_builder = bool(self.builder.get())
        self.launch_button.configure(state="normal" if has_builder and not self.launching else "disabled")
        self.randomizer_button.configure(state="normal" if has_builder and not self.launching else "disabled")
        test_state = "normal" if has_builder and not self.testing else "disabled"
        if self.test_button.cget("state") != test_state:
            self.test_button.configure(state=test_state)
        effect_state = "disabled" if self.pending_simulations else test_state
        for button in self.effect_buttons:
            if button.cget("state") != effect_state:
                button.configure(state=effect_state)
        self.browse.configure(state="disabled" if self.launching or connected else "normal")
        self.import_button.configure(state="disabled" if connected else "normal")
        if self.settings_window is not None:
            self.settings_window.refresh_connection(connected)
        self.twitch_button.configure(
            text=self.tr("Déconnecter Twitch" if connected else "Connecter Twitch"),
            state="normal" if connected or has_builder else "disabled",
            fg_color=RED if connected else GREEN, hover_color=RED_HOVER if connected else GREEN_HOVER,
        )

    def _browse(self) -> None:
        selected = filedialog.askopenfilename(
            parent=self, title=self.tr("Sélectionner le Longshot.exe du dossier de la version"),
            filetypes=[("Longshot.exe", "Longshot.exe")],
        )
        if selected:
            version = builder_version(Path(selected))
            if not version:
                messagebox.showerror(self.tr("Réglages Longshot"), self.tr("Sélectionne Longshot.exe dans le dossier d’une version installée."), parent=self)
                return
            try:
                self._save_desktop_settings(builder=selected)
            except OSError as error:
                messagebox.showerror(self.tr("Réglages Longshot"), str(error), parent=self)
                return
            self.builder.set(selected)
            self.game_status.show("Installation sélectionnée")
            self.game_version.set(version)
            self._refresh_buttons()

    def _bridge(self) -> LongshotBridge:
        return self.active_bridge or LongshotBridge(self.resources, Path(self.builder.get()), mod_dir=self.mod_dir)

    def _launch(self, *, randomizer: bool = False) -> None:
        if self.launching:
            return
        builder = Path(self.builder.get())
        profile = None
        if randomizer:
            try:
                builder, profile = randomizer_launch(LOCAL_DATA, builder)
                if not any(row.version == builder_version(builder) for row in self._bridge().profiles.profiles):
                    raise ValueError("La version Longshot du profil Randomizer est incompatible avec OOTCCR.")
            except (OSError, ValueError) as error:
                self.game_message.show(str(error))
                return
        bridge = LongshotBridge(self.resources, builder, profile, mod_dir=self.mod_dir, use_native_sword=not randomizer)
        bridge.on_wait = lambda action: self.events.put(("effect_waiting", action))
        self.active_bridge = bridge
        log_path = self.data / "longshot-launch.log"
        self.launching = True
        self.game_status.show("Démarrage…")
        self.game_message.show("Si Longshot demande les permissions du mod, accepte-les, puis ferme et relance le jeu dans le même mode.")
        self._refresh_buttons()
        self._log(self.game_message.get())

        def run() -> None:
            try:
                with log_path.open("w", encoding="utf-8") as log:
                    process = bridge.start(log=log,
                                           on_content_deferred=lambda: self.events.put(("content_deferred", None)))
                    self.events.put(("game_started", None))
                    self.events.put(("game_stopped", process.wait()))
            except (OSError, ValueError) as error:
                self.events.put(("game_error", str(error)))

        Thread(target=run, daemon=True).start()

    def _import_settings(self) -> None:
        selected = filedialog.askopenfilename(
            parent=self, title=self.tr("Choisir le fichier twitch_config.json d’OOTCC"),
            filetypes=[(self.tr("Configuration Twitch"), "*.json")],
        )
        if not selected:
            return
        try:
            config = json.loads(Path(selected).read_text(encoding="utf-8-sig"))
            if not isinstance(config, dict) or not all(isinstance(config.get(key), str) for key in ("client_id", "client_secret")):
                raise ValueError(self.tr("Ce fichier ne contient pas les réglages Twitch attendus."))
            if not isinstance(config.get("rewards", {}), dict):
                raise ValueError(self.tr("Le catalogue Twitch du fichier est invalide."))
            self._save_config(config)
        except (OSError, ValueError) as error:
            messagebox.showerror(self.tr("Importation Twitch"), str(error), parent=self)
            return
        self.client_id.set(self._credential("client_id"))
        self.client_secret.set(self._credential("client_secret"))
        self._refresh_reward_picker()
        if self.settings_window is not None:
            self.settings_window.reload()
        self._log(self.tr("Réglages Twitch importés."))

    def _save_config(self, config: dict) -> None:
        changed_id = config["client_id"] != self.twitch_config["client_id"]
        if changed_id:
            self.store.tokens_path.unlink(missing_ok=True)
        self.store.save_config(config)
        self.twitch_config = self.store.load_config()

    def _toggle_twitch(self) -> None:
        if self.client and self.client.is_running:
            self.client.disconnect()
            return
        client_id = self.client_id.get().strip()
        client_secret = self.client_secret.get().strip()
        if not client_id or not client_secret or client_id == DEFAULT_CONFIG["client_id"] or client_secret == DEFAULT_CONFIG["client_secret"]:
            messagebox.showinfo(self.tr("Connexion Twitch"), self.tr("Renseigne ton Client ID et ton Client Secret dans Configuration."), parent=self)
            self._open_settings()
            return
        try:
            self._save_config({**self.twitch_config, "client_id": client_id, "client_secret": client_secret})
        except OSError as error:
            messagebox.showerror(self.tr("Réglages Twitch"), str(error), parent=self)
            return
        bridge = LongshotBridge(self.resources, Path(self.builder.get()), mod_dir=self.mod_dir)
        config = self.twitch_config

        async def on_redeem(title: str, user_input: str, viewer: str) -> None:
            event = describe_redeem(self.twitch_config["rewards"], title, user_input, viewer)
            self.events.put(("reward", await apply_redeem_async(event, self.active_bridge or bridge)))

        self.client = TwitchBridgeClient(
            config_loader=lambda: config, tokens_loader=self.store.load_tokens, tokens_saver=self.store.save_tokens,
            on_redeem=on_redeem, on_status=lambda status: self.events.put(("twitch_status", status)),
        )
        self.twitch_status.show("Connexion…")
        if not self.store.tokens_path.exists():
            self._log(self.tr("Twitch ouvrira le navigateur pour te demander d’autoriser la connexion."))
        self.client.connect()
        self._refresh_buttons()

    def _test(self) -> None:
        event = describe_redeem(
            self.twitch_config["rewards"], self.reward_picker.get(), self.reward_input.get(),
        )
        self._run_test(event, report_in_sidebar=True)

    def _run_manual(self, title: str, user_input: str) -> None:
        event = describe_redeem(DEFAULT_CONFIG["rewards"], title, user_input)
        self._run_test(event, report_in_sidebar=False)

    def _teleport_spot(self, label: str, key: str) -> None:
        self._run_test(
            {"title": self.tr("Téléportation · {label}", label=label)}, report_in_sidebar=False,
            local_effect=("teleport_spot", {"choice": key}),
        )

    def _edit_inventory_item(self, name: str, slot: int, variant: int, *, add: bool) -> None:
        verb = self.tr("Ajouter" if add else "Enlever")
        self._run_test(
            {"title": f"{verb} {name}"}, report_in_sidebar=False,
            local_effect=("inventory_edit", {"slot": slot, "variant": variant, "add": add}),
        )

    def _change_upgrade(self, label: str, name: str, *, add: bool) -> None:
        verb = self.tr("Augmenter" if add else "Diminuer")
        self._run_test(
            {"title": f"{verb} · {label}"}, report_in_sidebar=False,
            local_effect=("inventory_upgrade", {"name": name, "add": add}),
        )

    def _change_rupees(self, value: str) -> None:
        try:
            amount = int(value.strip().replace("−", "-"))
        except ValueError:
            amount = None
        if amount is None or not -999 <= amount <= 999:
            self.game_message.show("Saisis un montant entier entre −999 et +999 rubis.")
            return
        self._run_test(
            {"title": self.tr("Rubis {amount:+d}", amount=amount)}, report_in_sidebar=False,
            local_effect=("rupees_delta", {"amount": amount}),
        )

    def _run_test(
        self, event: dict, *, report_in_sidebar: bool, local_effect: tuple[str, dict] | None = None,
    ) -> None:
        if self.testing or not self.builder.get() or (self.pending_simulations and not report_in_sidebar):
            return
        if report_in_sidebar:
            if self.simulation_bridge is None:
                self.simulation_bridge = self._bridge()
            bridge = self.simulation_bridge
            self.pending_simulations += 1
            self.test_status.set(self.tr("Simulations en cours · {count}", count=self.pending_simulations))
        else:
            bridge = self._bridge()
            self.testing = True
            self.game_message.show("{title} · en cours…", title=event["title"])
        self._refresh_buttons()

        def run() -> None:
            if local_effect is None:
                result = apply_redeem(event, bridge)
            else:
                result = {**event, **apply_game_effect(bridge, *local_effect)}
            self.events.put(("test_done" if report_in_sidebar else "manual_done", result))

        Thread(target=run, daemon=True).start()

    def _drain_events(self) -> None:
        while True:
            try:
                event, value = self.events.get_nowait()
            except Empty:
                break
            if event == "game_started":
                self.game_status.show("Session lancée")
            elif event == "content_deferred":
                message = "Accepte les permissions d’OOTCCR dans Longshot, puis ferme et relance Longshot pour activer les apparitions spéciales."
                self.game_message.show(message)
                self._log(self.tr(message))
            elif event == "effect_waiting":
                self._log(self.tr("Effet en attente · le jeu est occupé") + f" ({value})")
            elif event in ("game_error", "game_stopped"):
                self.launching = False
                self.active_bridge = None
                self.game_status.show("Jeu fermé" if value == 0 else "Échec du lancement")
                if value != 0:
                    self.game_message.show("Échec du lancement. Consulte le journal.")
                    self._log(self.tr("Longshot a quitté ({code}). Si le jeu était déjà ouvert, ferme-le puis relance-le ici.", code=value))
                    self._log(self.tr("Journal de lancement dans {path}", path=self.data / "longshot-launch.log"))
            elif event == "twitch_status":
                if value.startswith("Connected as "):
                    self.twitch_status.show("Connecté · {account}", account=value.removeprefix("Connected as "))
                elif value == "Disconnected":
                    self.twitch_status.show("Déconnecté")
                elif value.startswith("Error:"):
                    self.twitch_status.show("Erreur de connexion")
                    self._log(f"{self.tr('Erreur de connexion')} · {value.removeprefix('Error: ')}")
            else:
                if event == "manual_done":
                    self.testing = False
                detail = self._reward_detail(value)
                viewer = f" · {value['viewer']}" if value.get("viewer") else ""
                self._log(f"{value['title']}{viewer} — {detail}")
                if event == "test_done":
                    self.pending_simulations -= 1
                    if self.pending_simulations:
                        self.test_status.set(self.tr("Simulations en cours · {count}", count=self.pending_simulations))
                    else:
                        self.simulation_bridge = None
                        self.test_status.set(detail)
                elif event == "manual_done":
                    self.game_message.show("{title} · {detail}", title=value["title"], detail=detail)
                elif event == "reward":
                    self.last_event = value
                    self._show_last_reward(value, detail)
        self._refresh_buttons()
        self.event_poll = self.after(100, self._drain_events)

    def _show_last_reward(self, reward: dict, detail: str) -> None:
        byline = f" · {reward['viewer']}" if reward.get("viewer") else ""
        self.last_redeem.show("{title}{byline}\n{detail}", title=reward["title"], byline=byline, detail=detail)

    def _reward_detail(self, reward: dict) -> str:
        status = reward["status"]
        action = reward.get("reward", {}).get("action")
        quarter_heart = action == "quarter_heart"
        counters = (
            f" ({reward['before']} → {reward['after']})" if {"before", "after"} <= reward.keys() else ""
        )
        unavailable = {
            "magic_unavailable": "Link n’a pas encore de jauge de magie",
            "save_slot_required": "une sauvegarde active est nécessaire pour restaurer l’objet",
            "item_not_owned": "Link ne possède pas cet objet",
            "temporary_item_removal": "attends la fin du retrait temporaire de cet emplacement",
            "inventory_change_pending": "une modification est déjà en cours pour cet objet ou son sac",
            "capacity_in_use": "retire d’abord les objets et les munitions liés à cette capacité",
            "ammo_capacity_required": "il faut d’abord le sac ou le carquois correspondant",
            "bomb_strength_required": "le bracelet Goron n’a pas pu être ajouté",
            "teleport_cooldown": "attends 10 secondes entre deux téléportations",
            "teleport_age": "ce point d’arrivée est réservé à l’autre âge de Link",
            "cucco_raid_active": "une nuée de cocottes est déjà en cours",
            "spawn_content_restart": "Longshot doit être relancé après l’autorisation du mod pour charger cette apparition",
            "darklink_starting": "un duel contre Dark Link est déjà en train de démarrer",
            "darklink_temple_room": "dans le temple de l’Eau, déclenche le duel depuis la salle de Dark Link",
            "sword_age": "cette épée est réservée à l’autre âge de Link",
            "heart_limit": "Link a déjà 20 cœurs maximum",
            "heart_container_waiting": "un réceptacle de cœur attend déjà d’être ramassé",
            "heart_capacity_build": "le bridge des cœurs attend une partie chargée et une session compatible lancée par OOTCCR",
            "last_heart": "Link doit garder au moins un cœur maximum",
            "equipment_slot_pending": "un effet temporaire est déjà en cours pour cet emplacement",
            "native_equipment_build": "cette action nécessite une session Longshot compatible lancée par OOTCCR",
        }
        details = {
            "applied": "vie de Link fixée à ¼ de cœur" if quarter_heart else "effet appliqué{counters}",
            "already_applied": "Link est déjà à ¼ de cœur" if quarter_heart else "état déjà atteint",
            "queued": "effet accepté, en attente dans le jeu",
            "received_only": "récompense reçue, effet encore indisponible",
            "unsupported": "effet non pris en charge par ce portage",
            "invalid_input": reward.get("message", "saisie invalide"),
            "unknown_reward": "récompense inconnue",
            "unconfirmed": "modification non confirmée par le jeu",
            "refused": "modification refusée par le jeu",
            "partial": "effet partiel · {after}/{before}",
            "unavailable": reward.get("message") or unavailable.get(
                reward.get("reason"), "le jeu ne peut pas appliquer cet effet maintenant",
            ),
        }
        detail = details.get(status, status)
        if status == "invalid_input" and self.language == "en":
            detail = "Saisie attendue · {hint}"
        if status == "applied" and reward.get("reason") == "cucco_raid_started":
            detail = "nuée de cocottes lancée"
        if status == "applied" and reward.get("reason") == "darklink_duel_started":
            detail = "duel contre Dark Link lancé"
        if status == "applied" and reward.get("reason") == "heart_container_spawned":
            detail = "réceptacle apparu devant Link · ramasse-le pour gagner un cœur permanent"
        if status == "applied" and action == "heart_capacity" and reward.get("after") is not None:
            detail = "capacité de Link fixée à {hearts:g} cœurs pour 60 secondes"
        if status == "applied" and action == "heart_remove_permanent":
            detail = "un cœur maximum retiré de façon permanente"
        if reward.get("reason") == "slots_unequipped":
            if status == "applied":
                detail = "épée, masque et bottes déséquipés · ZR et ocarina bloqués · 10 secondes"
            elif status == "partial":
                detail = "{after}/{before} emplacements vidés · ZR et ocarina bloqués 10 secondes"
        if status == "applied" and reward.get("reason") == "temporary_equipment":
            detail = "équipement modifié pendant 120 secondes"
        if status == "unconfirmed" and reward.get("reason") == "darklink_not_engaged":
            detail = "Dark Link n’a pas engagé le combat"
        if status == "unconfirmed" and reward.get("reason") == "sword_equip_unconfirmed":
            detail = "Longshot n’a pas confirmé le changement d’épée"
        if status == "applied" and reward.get("destination") and action == "teleport":
            detail = "arrivée · {destination}"
        if detail == "effet appliqué{counters}":
            return self.tr(detail, counters=counters)
        if status == "partial":
            return self.tr(detail, after=reward.get("after", 0), before=reward.get("before", 0))
        if detail == "Saisie attendue · {hint}":
            return self.tr(detail, hint=self._reward_hint(reward.get("reward", {})))
        if detail == "arrivée · {destination}":
            return self.tr(detail, destination=self.catalog_label(reward["destination"]))
        if detail == "capacité de Link fixée à {hearts:g} cœurs pour 60 secondes":
            return self.tr(detail, hearts=reward["after"] / 4)
        return self.tr(detail)

    def _log(self, line: str) -> None:
        self.journal.configure(state="normal")
        self.journal.insert("end", f"{time.strftime('%H:%M:%S')}  {line}\n")
        if int(self.journal.index("end-1c").split(".")[0]) > 300:
            self.journal.delete("1.0", "2.0")
        self.journal.see("end")
        self.journal.configure(state="disabled")

    def _close(self) -> None:
        self.after_cancel(self.event_poll)
        if self.client and self.client.is_running:
            self.client.disconnect()
        self.destroy()


def main() -> None:
    data = LOCAL_DATA / "OOTCCR"
    try:
        window = DesktopWindow(ROOT, data)
    except (OSError, ValueError) as error:
        messagebox.showerror("Démarrage d’OOTCCR", str(error))
        return
    window.mainloop()


if __name__ == "__main__":
    main()
