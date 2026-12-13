# One-command setup (Windows 11 PowerShell). Run from the repo root: powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
$ErrorActionPreference = "Stop"
if ([int](node -p "process.versions.node.split('.')[0]") -lt 24) { throw "Node 24+ required" }
npm ci
Push-Location web; npm ci; Pop-Location
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r python-engine\requirements.lock -r python-engine\requirements-dev.txt
if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) { Write-Warning "ffmpeg not found on PATH (needed for audio conversion)" }
npm run build
Write-Host ""
Write-Host "Start (dev):  `$env:PYTHON = '$PWD\.venv\Scripts\python.exe'; npm run dev:all"
Write-Host "Start (owner web): `$env:NODE_ENV='production'; `$env:WEB_OWNER_TOKEN=[guid]::NewGuid().ToString('N'); `$env:PYTHON='$PWD\.venv\Scripts\python.exe'; npm run server"
