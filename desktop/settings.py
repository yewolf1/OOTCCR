from __future__ import annotations

import tkinter as tk
import webbrowser

import customtkinter as ctk

from desktop.reward_examples import REWARD_EXAMPLES
from desktop.widgets import Entry, ScrollableFrame
from twitch.client import TWITCH_REDIRECT_URL
from twitch.reward_catalog import DEFAULT_REWARD_CONFIG


DEVELOPER_CONSOLE = "https://dev.twitch.tv/console/apps"
CREATOR_DASHBOARD = "https://dashboard.twitch.tv/"

TEXT_ACTIONS = {
    "heart_capacity", "heart_fill", "magic_fill", "magic_capacity", "equipment_toggle", "sword_mode",
    "link_status", "item_toggle", "link_special_status", "special_spawn", "teleport", "ammo", "quest_status", "upgrade",
}

EFFECT_LABELS = {
    "kill_link": ("Vider la vie de Link", "Empty Link’s health"),
    "quarter_heart": ("Fixer la vie à ¼ de cœur", "Set health to ¼ heart"),
    "unequip_all_slots": ("Déséquiper l’épée, le masque et les bottes", "Unequip sword, mask and boots"),
    "rupees_delta": ("Modifier les rubis ({amount:+d})", "Change rupees ({amount:+d})"),
    "magic_fill": ("Remplissage de magie", "Magic fill"),
    "magic_capacity": ("Capacité de magie", "Magic capacity"),
    "heart_fill": ("Remplissage des cœurs", "Heart fill"),
    "heart_capacity": ("Capacité de cœurs temporaire", "Temporary heart capacity"),
    "heart_remove_permanent": ("Retirer un cœur maximum", "Remove one maximum heart"),
    "heart_give_permanent": ("Faire apparaître un réceptacle de cœur", "Spawn a heart container"),
    "item_toggle": ("Retirer un objet temporairement", "Temporarily remove an item"),
    "ammo": ("Ajouter ou retirer des munitions", "Add or remove ammo"),
    "equipment_toggle": ("Équipement temporaire", "Temporary equipment"),
    "upgrade": ("Amélioration d’inventaire", "Inventory upgrade"),
    "sword_mode": ("Mode épée", "Sword Mode"),
    "teleport": ("Téléportation", "Teleport"),
    "link_status": ("Brûler, geler ou électrocuter Link", "Burn, freeze or shock Link"),
    "link_special_status": ("Statut spécial de Link", "Special Link status"),
    "special_spawn": ("Apparition spéciale", "Special Spawn"),
    "quest_status": ("Objet ou chant de quête", "Quest item or song"),
}


class SettingsWindow(ctk.CTkToplevel):
    # CustomTkinter repaints the Windows title bar by running a nested event loop.
    # Skip that repaint while the main window is handling the click that opens this dialog.
    _deactivate_windows_window_header_manipulation = True

    def __init__(self, desktop):
        super().__init__(desktop)
        self.withdraw()
        self.desktop = desktop
        self.geometry("850x700")
        self.minsize(630, 510)
        self.transient(desktop)
        self.protocol("WM_DELETE_WINDOW", self._close)
        self.reload()
        self.deiconify()

    def text(self, french: str, english: str) -> str:
        return english if self.desktop.language == "en" else french

    def reload(self) -> None:
        self.titles = [
            (tk.StringVar(master=self, value=title), effect.copy())
            for title, effect in self.desktop.twitch_config["rewards"].items()
        ]
        self.render()

    def render(self, page: int = 0) -> None:
        for child in self.winfo_children():
            child.destroy()
        text = self.text
        self.title(text("Configuration d’OOTCCR", "OOTCCR settings"))
        toolbar = ctk.CTkFrame(self, fg_color="transparent")
        toolbar.pack(fill="x", padx=20, pady=(16, 5))
        ctk.CTkLabel(toolbar, text=text("Configuration", "Settings"), font=ctk.CTkFont(size=25, weight="bold")).pack(side="left")
        language = ctk.CTkSegmentedButton(toolbar, values=["Français", "English"], command=self._language)
        language.set(text("Français", "English"))
        language.pack(side="right")

        footer = ctk.CTkFrame(self, fg_color="transparent")
        footer.pack(side="bottom", fill="x", padx=20, pady=14)
        ctk.CTkButton(footer, text=text("Enregistrer", "Save"), command=self._save).pack(side="right")
        ctk.CTkButton(
            footer, text=text("Fermer", "Close"), command=self._close, fg_color="#475569",
        ).pack(side="right", padx=(0, 8))
        self.feedback = ctk.CTkLabel(footer, text="", anchor="w", justify="left", wraplength=325)
        self.feedback.pack(side="left", fill="x", expand=True)
        self.tabs = ctk.CTkTabview(self)
        self.tabs.pack(fill="both", expand=True, padx=20, pady=(0, 4))
        self.pages = [text("Connexion Twitch", "Twitch setup"), text("Récompenses", "Rewards"), text("Exemples", "Examples")]
        self._build_setup(self.tabs.add(self.pages[0]))
        self._build_rewards(self.tabs.add(self.pages[1]))
        self._build_examples(self.tabs.add(self.pages[2]))
        self.tabs.set(self.pages[page])

    def _language(self, value: str) -> None:
        page = self.pages.index(self.tabs.get())
        if self.desktop._set_language("en" if value == "English" else "fr"):
            self.render(page)

    def _section(self, container, title: str, body: str) -> None:
        ctk.CTkLabel(
            container, text=title, anchor="w", font=ctk.CTkFont(size=16, weight="bold"),
        ).pack(fill="x", pady=(8, 2))
        self._paragraph(container, body)

    def _paragraph(self, container, body: str) -> None:
        label = ctk.CTkLabel(container, text=body, anchor="w", justify="left", wraplength=510)
        label.pack(fill="x", pady=(0, 6))

    def _link(self, container, label: str, url: str) -> None:
        ctk.CTkButton(
            container, text=label, command=lambda: webbrowser.open_new_tab(url),
        ).pack(anchor="w", pady=(0, 8))

    def _build_setup(self, page) -> None:
        text = self.text
        content = ScrollableFrame(page, fg_color="transparent")
        content.pack(fill="both", expand=True, padx=8, pady=4)
        self._section(content, text("1. Enregistrer OOTCCR sur Twitch", "1. Register OOTCCR on Twitch"), text(
            "Active la double authentification sur ton compte Twitch. Dans la console développeur, ouvre "
            "Applications et enregistre une application avec un nom unique, par exemple OOTCCR suivi du nom de ta chaîne. "
            "Choisis le type de client Confidentiel et une catégorie adaptée. Ajoute cette URL de redirection OAuth avant de créer l’application.",
            "Enable two-factor authentication on your Twitch account. In the Developer Console, open Applications "
            "and register an app with a unique name, such as OOTCCR followed by your channel name. Choose the Confidential "
            "client type and an appropriate category. Add this OAuth redirect URL before creating the app.",
        ))
        redirect_row = ctk.CTkFrame(content, fg_color="transparent")
        redirect_row.pack(fill="x", pady=(1, 8))
        ctk.CTkLabel(redirect_row, text=TWITCH_REDIRECT_URL).pack(side="left", padx=(0, 8))
        ctk.CTkButton(
            redirect_row, text=text("Copier l’URL", "Copy URL"), width=100, command=self._copy_redirect,
        ).pack(side="left")
        self._link(content, text("Ouvrir la console développeur Twitch", "Open the Twitch Developer Console"), DEVELOPER_CONSOLE)

        self._section(content, text("2. Copier les identifiants", "2. Copy your credentials"), text(
            "Ouvre la page Gérer de l’application Twitch. Copie son Client ID, puis génère un Client Secret. "
            "Colle les deux valeurs ci-dessous. Garde le Client Secret privé.",
            "Open the Twitch app’s Manage page. Copy its Client ID, then generate a Client Secret. "
            "Paste both values below. Keep your Client Secret private.",
        ))
        self.credential_fields = []
        for label, variable in (("Client ID", self.desktop.client_id), ("Client Secret", self.desktop.client_secret)):
            ctk.CTkLabel(content, text=label, anchor="w").pack(fill="x")
            entry = Entry(content, textvariable=variable, show="•")
            entry.pack(fill="x", pady=(0, 6))
            self.credential_fields.append(entry)
        self.refresh_connection(bool(self.desktop.client and self.desktop.client.is_running))

        self._section(content, text("3. Créer ou associer les récompenses", "3. Create or match rewards"), text(
            "Dans le tableau de bord créateur, ouvre Récompenses spectateur, Points de chaîne, puis Gérer les récompenses. "
            "Crée les récompenses souhaitées ou réutilise celles de ta chaîne. Dans l’onglet Récompenses d’OOTCCR, "
            "saisis le titre exactement comme sur Twitch. Active la saisie de texte sur Twitch pour les effets qui l’exigent.",
            "In the Creator Dashboard, open Viewer Rewards, Channel Points, then Manage Rewards. Create the rewards "
            "you want or reuse your channel’s existing rewards. In OOTCCR’s Rewards tab, enter the title exactly as it "
            "appears on Twitch. Turn on the viewer text input option on Twitch for effects that require it.",
        ))
        self._link(content, text("Ouvrir le tableau de bord créateur", "Open the Creator Dashboard"), CREATOR_DASHBOARD)

        self._section(content, text("4. Autoriser et tester la connexion", "4. Authorize and test the connection"), text(
            "Enregistre, lance Longshot depuis OOTCCR et charge une sauvegarde. Clique sur Connecter Twitch. Dans le "
            "navigateur, autorise l’accès aux récompenses avec le compte propriétaire de la chaîne. "
            "Tu peux d’abord simuler une récompense dans OOTCCR, puis tester une vraie récompense sur ta chaîne.",
            "Save, launch Longshot from OOTCCR, and load a save. Click Connect Twitch. In your browser, authorize "
            "access to rewards using the account that owns the channel. You can simulate a reward in OOTCCR first, "
            "then test a real reward on your channel.",
        ))

    def _build_rewards(self, page) -> None:
        text = self.text
        self._paragraph(page, text(
            "Modifie les titres utilisés pour associer les récompenses Twitch aux effets d’OOTCCR.",
            "Edit the titles used to match Twitch rewards to OOTCCR effects.",
        ))
        content = ScrollableFrame(page, fg_color="transparent")
        content.pack(fill="both", expand=True)
        content.grid_columnconfigure(1, weight=1)
        ctk.CTkLabel(content, text=text("Effet dans OOTCCR", "OOTCCR effect"), anchor="w").grid(row=0, column=0, sticky="ew", padx=(4, 8))
        ctk.CTkLabel(content, text=text("Titre sur Twitch", "Twitch title"), anchor="w").grid(row=0, column=1, sticky="ew")
        for row, (title, effect) in enumerate(self.titles, start=1):
            action = effect.get("action")
            labels = EFFECT_LABELS.get(action)
            label = text(*labels) if labels else str(action or "—")
            if action == "rupees_delta":
                amount = effect.get("amount", 0)
                label = label.format(amount=amount if isinstance(amount, int) else 0)
            requires_input = action in TEXT_ACTIONS
            ctk.CTkLabel(content, text=label, anchor="w", justify="left", wraplength=200).grid(
                row=row * 2 - 1, column=0, rowspan=2, sticky="w", padx=(4, 8), pady=4,
            )
            Entry(content, textvariable=title).grid(row=row * 2 - 1, column=1, sticky="ew", pady=(5, 0), padx=(0, 6))
            hint = self.desktop._reward_hint(effect) if requires_input else text("Saisie libre désactivée", "Viewer text input off")
            if requires_input:
                hint = text("Saisie requise", "Viewer input required") + " · " + hint
            ctk.CTkLabel(content, text=hint, anchor="w", justify="left", wraplength=380, text_color="#b9c3cf").grid(
                row=row * 2, column=1, sticky="w", padx=(3, 6), pady=(0, 3),
            )

    def _build_examples(self, page) -> None:
        text = self.text
        self._paragraph(page, text(
            "Exemples de récompenses avec des prix indicatifs en points de chaîne.",
            "Sample rewards with suggested prices in channel points.",
        ))
        content = ScrollableFrame(page, fg_color="transparent")
        content.pack(fill="both", expand=True)
        for title, price, french, english in REWARD_EXAMPLES:
            description = text(french, english)
            card = ctk.CTkFrame(content)
            card.pack(fill="x", padx=(0, 6), pady=(0, 8))
            card.grid_columnconfigure(0, weight=1)
            ctk.CTkLabel(card, text=title, anchor="w", font=ctk.CTkFont(size=15, weight="bold")).grid(
                row=0, column=0, sticky="ew", padx=12, pady=(8, 2),
            )
            ctk.CTkLabel(card, text=f"{price} points", anchor="e").grid(
                row=0, column=1, sticky="e", padx=12, pady=(8, 2),
            )
            ctk.CTkLabel(card, text=description, anchor="w", justify="left", wraplength=480).grid(
                row=1, column=0, columnspan=2, sticky="ew", padx=12,
            )
            requires_input = DEFAULT_REWARD_CONFIG[title]["action"] in TEXT_ACTIONS
            input_hint = text("Saisie requise", "Viewer input required") if requires_input else text(
                "Saisie libre désactivée", "Viewer text input off",
            )
            ctk.CTkLabel(card, text=input_hint, anchor="w", text_color="#b9c3cf").grid(
                row=2, column=0, sticky="w", padx=12, pady=(4, 8),
            )
            buttons = ctk.CTkFrame(card, fg_color="transparent")
            buttons.grid(row=2, column=1, sticky="e", padx=12, pady=(4, 8))
            ctk.CTkButton(
                buttons, text=text("Copier le titre", "Copy title"), width=105, fg_color="#475569",
                command=lambda value=title: self._copy_text(value, text("Titre copié.", "Title copied.")),
            ).pack(side="left", padx=(0, 6))
            ctk.CTkButton(
                buttons, text=text("Copier la description", "Copy description"), fg_color="#475569",
                command=lambda value=description: self._copy_text(value, text("Description copiée.", "Description copied.")),
            ).pack(side="left")

    def _copy_text(self, value: str, message: str) -> None:
        self.clipboard_clear()
        self.clipboard_append(value)
        self.feedback.configure(text=message)

    def _copy_redirect(self) -> None:
        self._copy_text(TWITCH_REDIRECT_URL, self.text("URL copiée.", "URL copied."))

    def refresh_connection(self, connected: bool) -> None:
        state = "disabled" if connected else "normal"
        for widget in self.credential_fields:
            if widget.cget("state") != state:
                widget.configure(state=state)

    def _save(self) -> None:
        text = self.text
        rewards = {}
        seen = set()
        for field, effect in self.titles:
            title = field.get().strip()
            if not title or title.casefold() in seen:
                self.tabs.set(self.pages[1])
                self.feedback.configure(text=text(
                    "Chaque récompense doit avoir un titre unique et non vide.",
                    "Each reward needs a unique, non-empty title.",
                ))
                return
            seen.add(title.casefold())
            rewards[title] = effect
        try:
            self.desktop._save_settings_rewards(rewards)
        except OSError as error:
            self.feedback.configure(text=str(error))
            return
        for field, title in zip((field for field, _ in self.titles), rewards):
            field.set(title)
        self.feedback.configure(text=text("Configuration enregistrée.", "Settings saved."))

    def _close(self) -> None:
        self.desktop.settings_window = None
        self.destroy()
