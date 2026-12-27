@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "NODE_OPTIONS="
set "NODE_PATH="
chcp 65001 >nul
if not exist "%~dp0runtime\node.exe" (
  echo Missing runtime. Extract the entire ZIP before starting SWARM_DESIGN.
  pause
  exit /b 1
)
"%~dp0runtime\node.exe" "%~dp0windows\start.mjs" chat
set "code=%ERRORLEVEL%"
if not "%code%"=="0" pause
exit /b %code%
