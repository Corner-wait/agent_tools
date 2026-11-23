@echo off
chcp 65001 >nul
title AnonBuddy Skin - 还原
cd /d "%~dp0"

echo.
echo   正在把 WorkBuddy 还原成官方界面...
echo.
pause

node "src\cli.mjs" pause

echo.
echo   [OK] 已还原。
echo.
echo   注意：这一步只卸皮肤。桌面图标和开机自启还接着换肤流程，
echo   下次开机、双击图标仍会带上皮肤。想连那些一起还原：
echo     powershell -File scripts\setup-autoskin.ps1 -Undo
echo.
pause
