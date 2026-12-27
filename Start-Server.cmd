@echo off
setlocal
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22 or later is required for the local editor server and CLI.
  pause
  exit /b 1
)
cd /d "%~dp0"
node "%~dp0apps\cli\mwb.mjs" ui --open
if errorlevel 1 pause
