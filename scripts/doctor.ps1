$ErrorActionPreference = 'Stop'
$Cli = Join-Path $PSScriptRoot '..\apps\cli\mwb.mjs'
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js 22+ is required for CLI diagnostics and the checked-out editor.' }
& node $Cli doctor --json
if ($LASTEXITCODE -ne 0) { throw "Doctor failed with exit code $LASTEXITCODE." }
