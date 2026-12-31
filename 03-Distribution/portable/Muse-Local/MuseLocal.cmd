@echo off
setlocal
set "NODE="
for %%I in (node.exe) do set "NODE=%%~$PATH:I"
if not defined NODE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "NODE=%ProgramFiles(x86)%\nodejs\node.exe"
if not defined NODE if exist "%USERPROFILE%\tools\node\node.exe" set "NODE=%USERPROFILE%\tools\node\node.exe"
if not defined NODE (
  echo 未找到 Node.js，请先安装 Node.js 18 及以上版本。
  pause
  exit /b 1
)
start "" "%NODE%" "%~dp0app\server.mjs" --open
