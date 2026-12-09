#!/bin/bash
# Install the provisioning profiles embedded in a freshly exported .ipa.
# Run this whenever you export a new Archive.xcarchive build, so Xcode signs
# later builds with the newest App Store profiles (and so the manual signing
# specifiers pinned in project.pbxproj match what was actually used).
# Usage: ./refresh-profiles.sh <path/to/LinkLoop.ipa>
set -euo pipefail

IPA="${1:?usage: ./refresh-profiles.sh <build.ipa>}"
[ -f "$IPA" ] || { echo "file not found: $IPA" >&2; exit 1; }

PROFILE_DIR="$HOME/Library/MobileDevice/Provisioning Profiles"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$PROFILE_DIR"

unzip -o -q "$IPA" -d "$TMP"

install_profile() {
  local src="$1" label="$2"
  if [ -f "$src" ]; then
    cp "$src" "$PROFILE_DIR/$label.mobileprovision"
    echo "installed $label  ←  $src"
  else
    echo "  (skip) $src not present in IPA" >&2
  fi
}

echo "==> Installing profiles from $IPA"
install_profile "$TMP/Payload/LinkLoop.app/embedded.mobileprovision" linkloop-main
install_profile "$TMP/Payload/LinkLoop.app/PlugIns/LinkLoopWidgets.appex/embedded.mobileprovision" linkloop-widgets
install_profile "$TMP/Payload/LinkLoop.app/Watch/LinkLoopWatch.app/embedded.mobileprovision" linkloop-watch
install_profile "$TMP/Payload/LinkLoop.app/Watch/LinkLoopWatch.app/PlugIns/LinkLoopWatchWidgets.appex/embedded.mobileprovision" linkloop-watchwidgets
echo "==> Done."