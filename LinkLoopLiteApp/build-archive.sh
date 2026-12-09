#!/bin/bash
# Build LinkLoop for store release: iOS IPA + Android AAB, staged in ../builds/.
# Signs both with the App Store distribution config that's already in the repo,
# then cleans up the intermediate archive so only ipa + aab + ExportOptions remain.
# Usage: ./build-archive.sh [version]   (defaults to the version in app.json)
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$APP_DIR/.." && pwd)"
CRED="$APP_DIR/credentials.json"
PBXPROJ="$APP_DIR/ios/LinkLoop.xcodeproj/project.pbxproj"

VERSION="${1:-$(python3 -c 'import json;print(json.load(open("'"$APP_DIR"'/app.json"))["expo"]["version"])')}"
BN="$(python3 -c 'import json;print(json.load(open("'"$APP_DIR"'/app.json"))["expo"]["ios"]["buildNumber"])')"
VC="$(python3 -c 'import json;print(json.load(open("'"$APP_DIR"'/app.json"))["expo"]["android"]["versionCode"])')"

DEST="$REPO_ROOT/builds/v${VERSION}_$(date +%Y-%m-%d)"
mkdir -p "$DEST"

echo "==> Building LinkLoop v$VERSION   (iOS build $BN / Android versionCode $VC)"
echo "==> Output dir: $DEST"

# ---------------- iOS ----------------
echo "==> [1/4] xcodebuild archive"
xcodebuild archive \
  -workspace "$APP_DIR/ios/LinkLoop.xcworkspace" \
  -scheme LinkLoop \
  -configuration Release \
  -archivePath "$DEST/LinkLoop.xcarchive" \
  -allowProvisioningUpdates

echo "==> [2/4] Generate manual ExportOptions + export IPA"
python3 - "$PBXPROJ" "$DEST/ExportOptions.plist" <<'PYEOF'
import plistlib, re, sys

pbx, out = sys.argv[1], sys.argv[2]
text = open(pbx).read()

pairs = {}
for m in re.finditer(r'\w{24} /\* Release \*/ = \{(.*?)\n\t\t\tname = Release;\n\t\t\};\n?', text, re.S):
    blk = m.group(1)
    bid = re.search(r'PRODUCT_BUNDLE_IDENTIFIER = ([^;\s]+);', blk)
    spec = re.search(r'PROVISIONING_PROFILE_SPECIFIER = "([^"]+)";', blk)
    if bid and spec:
        pairs[bid.group(1)] = spec.group(1)

if len(pairs) < 4:
    raise SystemExit(f"Expected 4 Release target profiles, found {len(pairs)}: {pairs}")

opts = {
    "method": "app-store-connect",
    "signingStyle": "manual",
    "teamID": "CT3KS56744",
    "signingCertificate": "iPhone Distribution: VibeCMD LLC (CT3KS56744)",
    "provisioningProfiles": pairs,
    "uploadSymbols": True,
}
with open(out, "wb") as f:
    plistlib.dump(opts, f)
print("  ExportOptions generated for:", ", ".join(sorted(pairs)))
PYEOF

xcodebuild -exportArchive \
  -archivePath "$DEST/LinkLoop.xcarchive" \
  -exportOptionsPlist "$DEST/ExportOptions.plist" \
  -exportPath "$DEST/ipa_out" \
  -allowProvisioningUpdates

mv "$DEST/ipa_out/LinkLoop.ipa" "$DEST/LinkLoop-v${VERSION}-b${BN}.ipa"
rm -rf "$DEST/ipa_out" "$DEST/LinkLoop.xcarchive"

# ---------------- Android ----------------
echo "==> [3/4] ./gradlew bundleRelease"
[ -f "$CRED" ] || { echo "missing $CRED (Android keystore)"; exit 1; }
eval "$(python3 - "$APP_DIR" "$CRED" <<'PYEOF'
import json, os, sys
app_dir, cred_path = sys.argv[1], sys.argv[2]
c = json.load(open(cred_path))["android"]["keystore"]
store = c["keystorePath"]
if not os.path.isabs(store):
    store = os.path.join(app_dir, store)
print(f'export LINKLOOP_UPLOAD_STORE_FILE={store!r}')
print(f'export LINKLOOP_UPLOAD_STORE_PASSWORD={c["keystorePassword"]!r}')
print(f'export LINKLOOP_UPLOAD_KEY_ALIAS={c["keyAlias"]!r}')
print(f'export LINKLOOP_UPLOAD_KEY_PASSWORD={c["keyPassword"]!r}')
PYEOF
)"

cd "$APP_DIR/android"
./gradlew bundleRelease
AAB="$APP_DIR/android/app/build/outputs/bundle/release/app-release.aab"
mv "$AAB" "$DEST/LinkLoop-v${VERSION}-vc${VC}.aab"

# ---------------- Verify + done ----------------
echo "==> [4/4] Verify + stage artifacts"
unzip -p "$DEST/LinkLoop-v${VERSION}-b${BN}.ipa" Payload/LinkLoop.app/Info.plist 2>/dev/null \
  | plutil -convert json -o - - 2>/dev/null \
  | python3 -c "import json,sys; d=json.load(sys.stdin); print('  IPA:', d['CFBundleShortVersionString'], '(build', d['CFBundleVersion'] + ')')" || true

echo "==> Done. Build outputs:"
ls -la "$DEST"