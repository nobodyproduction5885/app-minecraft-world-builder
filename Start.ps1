$ErrorActionPreference = 'Stop'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw 'Node.js 22 or later is required to launch the checked-out development app.' }
Push-Location $PSScriptRoot
try { & node (Join-Path $PSScriptRoot 'apps\cli\mwb.mjs') ui --open }
finally { Pop-Location }
