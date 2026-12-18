@echo off
cd /d "%~dp0"
python -m PyInstaller --noconfirm OOTCCR.spec
exit /b %errorlevel%
