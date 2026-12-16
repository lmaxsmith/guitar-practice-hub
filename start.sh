#!/usr/bin/env bash
# One-command start: ./start.sh  (optional: PORT=8080 ./start.sh)
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed."
  echo "  macOS:  brew install node   (or the installer from https://nodejs.org)"
  echo "  Linux:  use your package manager or https://nodejs.org"
  exit 1
fi

major=$(node -p 'process.versions.node.split(".")[0]')
if [ "$major" -lt 18 ]; then
  echo "Node.js 18 or newer is required (found $(node --version))."
  exit 1
fi

# Piles 2 and 3 live here, git-ignored.
mkdir -p data media

exec node server/server.js
