@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "NODE_OPTIONS="
set "NODE_PATH="
if not exist "%~dp0runtime\node.exe" (
  echo Missing runtime. Extract the entire ZIP before starting SWARM_DESIGN.
  exit /b 1
)
"%~dp0runtime\node.exe" "%~dp0windows\start.mjs" command %*
set "code=%ERRORLEVEL%"
exit /b %code%
