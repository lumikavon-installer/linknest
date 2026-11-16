@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is missing. See README.md for prerequisites.
  pause
  exit /b 1
)
where cargo >nul 2>nul
if errorlevel 1 (
  echo Rust/Cargo is missing. See README.md for prerequisites.
  pause
  exit /b 1
)
call npm ci
if errorlevel 1 (
  pause
  exit /b 1
)
call npm run build:windows
if errorlevel 1 (
  echo Build failed. Check the error above and README.md.
  pause
  exit /b 1
)
echo Installer output: src-tauri\target\release\bundle\nsis\
pause
