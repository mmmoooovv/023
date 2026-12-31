@echo off
setlocal
set "HERE=%~dp0"
set "ROOT=%HERE%..\.."
set "DSH_HOME=%APPDATA%\DeepSeekHarnessRust\dsh-home"
if not exist "%~dp0DSH-Rust\DSH-Rust.exe" (
  echo DSH-Rust.exe not found under "%~dp0DSH-Rust"
  pause
  exit /b 1
)
rem First launch on a fresh clone: seed the DSH runtime profile (plugins, model routes,
rem MCP rows, kernel prompt) from 04-Operations\dsh-home-seed into %APPDATA%.
if not exist "%DSH_HOME%\profiles\dsh\package.json" (
  echo [023] first launch: seeding DSH runtime profile from 04-Operations\dsh-home-seed ...
  powershell -NoProfile -ExecutionPolicy Bypass -File "%HERE%..\installer\install-runtime-seed.ps1" -Root "%ROOT%" -NoRestart
)
start "" "%~dp0DSH-Rust\DSH-Rust.exe" %*
exit /b 0
