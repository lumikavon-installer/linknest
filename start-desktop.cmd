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
if not exist "node_modules" (
  call npm ci
  if errorlevel 1 exit /b 1
)
call npm run desktop:dev
if errorlevel 1 (
  echo Desktop startup failed. Check the error above and README.md.
  pause
  exit /b 1
)
