@echo off
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22 or later is required for the CLI. The visual editor runs without Node.
  exit /b 1
)
node "%~dp0apps\cli\mwb.mjs" %*
exit /b %errorlevel%
