#!/usr/bin/env sh
# BREACHLINE quick install for macOS / Linux.
# Checks for Node.js, installs dependencies and optionally starts the game.
# Usage:  ./install.sh [--run]
set -e
cd "$(dirname "$0")"

echo "== BREACHLINE installer =="

# Node.js 20.19+ or 22.12+ is required (Vite 7).
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js was not found."
  echo "Install the LTS version from https://nodejs.org (or with your package manager / nvm), then run this script again."
  exit 1
fi
version=$(node -v | sed 's/^v//')
major=$(echo "$version" | cut -d. -f1)
minor=$(echo "$version" | cut -d. -f2)
if { [ "$major" -eq 20 ] && [ "$minor" -ge 19 ]; } || { [ "$major" -eq 22 ] && [ "$minor" -ge 12 ]; } || [ "$major" -ge 23 ]; then
  echo "Node.js $version found."
else
  echo "Node.js $version is too old. BREACHLINE needs 20.19+ or 22.12+."
  echo "Update from https://nodejs.org, then run this script again."
  exit 1
fi

echo "Installing dependencies (npm ci)..."
npm ci

echo
echo "Installed. To play:"
echo "  npm run dev      then open the address it prints (usually http://localhost:5173)"
echo "  npm test         run the gameplay tests"
echo "  npm run build    production build into dist/"

if [ "$1" = "--run" ]; then
  echo
  echo "Starting the game..."
  npm run dev -- --open
fi
