import customtkinter as ctk


class Entry(ctk.CTkEntry):
    """Detach traces on variables that survive a language change."""

    def destroy(self):
        if self._textvariable_callback_name:
            self._textvariable.trace_remove("write", self._textvariable_callback_name)
        super().destroy()


class ScrollableFrame(ctk.CTkScrollableFrame):
    """Release CustomTkinter's global bindings when switching layouts."""

    def __init__(self, *args, **kwargs):
        self._global_bindings = []
        super().__init__(*args, **kwargs)

    def bind_all(self, sequence=None, func=None, add=None):
        binding = super().bind_all(sequence, func, add)
        if func and binding:
            self._global_bindings.append((sequence, binding))
        return binding

    def destroy(self):
        root = self._root()
        for sequence, binding in self._global_bindings:
            root._unbind(("bind", "all", sequence), binding)
        self._global_bindings.clear()
        super().destroy()
