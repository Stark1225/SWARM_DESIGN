@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
if not defined LOCALAPPDATA exit /b 1
set "PATH=%~dp0;%PATH%"
if not exist "%LOCALAPPDATA%\SWARM_DESIGN\workspace" mkdir "%LOCALAPPDATA%\SWARM_DESIGN\workspace"
cd /d "%LOCALAPPDATA%\SWARM_DESIGN\workspace" || exit /b 1
echo SWARM_DESIGN  ^|  Type codex or codex --version. Type exit to close.
"%SystemRoot%\System32\cmd.exe" /d /k
