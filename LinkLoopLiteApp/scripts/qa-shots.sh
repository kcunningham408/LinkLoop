#!/usr/bin/env bash
# Shoot every screen on a booted simulator through its deep link.
# Read-only: it only navigates, it never taps buttons or submits anything.
#
#   scripts/qa-shots.sh [output-dir] [device]
#
# Defaults: ./qa-shots and "booted". Start Metro first (npx expo start
# --dev-client) and open the dev build once so the app is running.
set -euo pipefail

OUT="${1:-qa-shots}"
DEVICE="${2:-booted}"
ROUTES=(home circle askloop settings profile pump pump/connect alerts glucose/check
  messages insights mood supplies challenges achievements weekly-report story watch shared-pump)

mkdir -p "$OUT"
for route in "${ROUTES[@]}"; do
  name="${route//\//_}"
  xcrun simctl openurl "$DEVICE" "linkloop://$route" >/dev/null
  sleep 4
  xcrun simctl io "$DEVICE" screenshot "$OUT/$name.png" >/dev/null 2>&1
  echo "shot $name"
done
echo "Saved ${#ROUTES[@]} screens to $OUT"
