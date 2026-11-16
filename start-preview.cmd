@echo off
setlocal
cd /d "%~dp0"
if not exist "preview\index.html" (
  echo Preview not found. Run npm ci and npm run build:preview first.
  pause
  exit /b 1
)
start "" "%~dp0preview\index.html"
