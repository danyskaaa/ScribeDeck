#!/usr/bin/env bash
# build-apk.sh — build a debug APK of ScribeDeck (Linux/macOS shortcut).
# The real logic lives in scripts/android.mjs so it also works on Windows:
#   npm run android:apk            (any OS)
#   build-apk.cmd                  (Windows)
#   ./build-apk.sh [--clean]       (Linux/macOS)
set -euo pipefail
exec node "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/scripts/android.mjs" apk "$@"
