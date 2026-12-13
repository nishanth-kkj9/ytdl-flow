#!/usr/bin/env bash
# One-command setup (Linux / macOS / WSL2). Run from the repo root: bash scripts/setup.sh
set -euo pipefail
node -e 'process.exit(+process.versions.node.split(".")[0] >= 24 ? 0 : 1)' || { echo "Node 24+ required"; exit 1; }
npm ci
(cd web && npm ci)
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r python-engine/requirements.lock -r python-engine/requirements-dev.txt
command -v ffmpeg >/dev/null || echo "WARNING: ffmpeg not found on PATH (needed for audio conversion)"
npm run build
echo
echo "Done. Start (dev):   PYTHON=\$PWD/.venv/bin/python npm run dev:all"
echo "Start (owner web):   export NODE_ENV=production WEB_OWNER_TOKEN=\$(openssl rand -hex 24) PYTHON=\$PWD/.venv/bin/python; npm run server"
