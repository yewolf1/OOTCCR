import os
import sys


# PyInstaller's windowed bootloader leaves these streams unset. Dependencies
# such as CustomTkinter still write diagnostics during import.
if sys.stdout is None:
    sys.stdout = open(os.devnull, "w", encoding="utf-8")
if sys.stderr is None:
    sys.stderr = open(os.devnull, "w", encoding="utf-8")
