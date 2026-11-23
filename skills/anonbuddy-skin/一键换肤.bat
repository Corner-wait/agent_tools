@echo off
chcp 65001 >nul
title AnonBuddy Skin - 国内版 WorkBuddy 换肤
cd /d "%~dp0"

echo.
echo   ============================================
echo     AnonBuddy Skin    国内版 WorkBuddy 换肤
echo   ============================================
echo.
echo   这个包是给 国内版（workbuddy.cn）准备的，
echo   会去找 WorkBuddy.exe、用 9334 端口。
echo.
echo   皮肤是注入进渲染进程的，重启就没了，
echo   所以要带着调试端口把它启动起来，再把皮肤注进去。
echo.
echo   如果 WorkBuddy 已经开着，脚本会等你先退出它 --
echo     右键点右下角托盘的图标，选「退出」。
echo     点窗口右上角的 X 只会缩到托盘，不算真的退出。
echo.
pause

node "scripts\launch-and-skin.mjs" --prefer cn --port 9334 --theme last --timeout 300 --setup

if errorlevel 1 (
  echo.
  echo   [失败] 上面有报错信息，把它整段发给 AI 看看。
  echo.
  echo   如果提示"找不到 node"，说明 PATH 里没有 Node.js。
  echo   装一个 Node 20+ 再双击本文件即可（WorkBuddy 自带的那份只有它自己认得）。
) else (
  echo.
  echo   [OK] 皮肤已经注入，右上角那颗浮动按钮点开就能换主题。
  echo.
  echo   桌面图标、开始菜单和开机自启也一并接好了，
  echo   以后开机、双击图标就是自带皮肤的，不用再跑别的命令。
  echo.
  echo   想撤销这些改动：
  echo     powershell -File scripts\setup-autoskin.ps1 -Undo
)
echo.
echo   下次想让启动过程完全安静（不闪这个黑框），双击 一键换肤.vbs。
echo.
pause
