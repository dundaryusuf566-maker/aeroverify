#!/usr/bin/env sh
# AeroVerify (Linux / macOS): sets up whatever is missing, starts the app and opens the browser.
# Usage: sh aeroverify.sh   [--no-browser] [--port 3001]
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 20.6+ is required: https://nodejs.org  (Linux: your package manager, macOS: brew install node)"
  echo "Node.js 20.6+ gerekli: https://nodejs.org  (Linux: paket yöneticiniz, macOS: brew install node)"
  exit 1
fi
exec node scripts/aeroverify.mjs start "$@"
