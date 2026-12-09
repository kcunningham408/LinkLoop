#!/bin/bash
# Bump LinkLoop version across every source of truth in one shot:
#   app.json, android/app/build.gradle, and all 4 iOS Info.plists.
# Usage: ./bump-version.sh <version> [buildNumber] [versionCode]
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VERSION="${1:?usage: ./bump-version.sh <version> [buildNumber] [versionCode]}"
BN="${2:-}"
VC="${3:-}"

[ -z "$BN" ] && BN="$(python3 -c 'import json;print(json.load(open("'"$APP_DIR"'/app.json"))["expo"]["ios"]["buildNumber"])')"
[ -z "$VC" ] && VC="$(python3 -c 'import json;print(json.load(open("'"$APP_DIR"'/app.json"))["expo"]["android"]["versionCode"])')"

python3 - "$APP_DIR" "$VERSION" "$BN" "$VC" <<'PYEOF'
import json, re, sys

app_dir, version, bn, vc = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])

# --- app.json ---
p = f"{app_dir}/app.json"
with open(p) as f:
    data = json.load(f)
data["expo"]["version"] = version
data["expo"]["ios"]["buildNumber"] = bn
data["expo"]["android"]["versionCode"] = vc
with open(p, "w") as f:
    json.dump(data, f, indent=2)
    f.write("\n")

# --- android/app/build.gradle ---
g = f"{app_dir}/android/app/build.gradle"
text = open(g).read()
text = re.sub(r'versionName "[^"]*"', f'versionName "{version}"', text)
text = re.sub(r'(versionCode )\d+', rf'\g<1>{vc}', text, count=1)
open(g, "w").write(text)

# --- iOS Info.plists (main + widgets + watch + watch widgets) ---
plists = [
    "ios/LinkLoop/Info.plist",
    "ios/LinkLoopWidgets/Info.plist",
    "ios/LinkLoopWatch/Info.plist",
    "ios/LinkLoopWatchWidgets/Info.plist",
]
for rel in plists:
    fq = f"{app_dir}/{rel}"
    x = open(fq).read()
    x = re.sub(r'(<key>CFBundleShortVersionString</key>\s*<string>)[^<]*(</string>)',
               rf'\g<1>{version}\g<2>', x)
    x = re.sub(r'(<key>CFBundleVersion</key>\s*<string>)[^<]*(</string>)',
               rf'\g<1>{bn}\g<2>', x)
    open(fq, "w").write(x)

print(f"Bumped to v{version} (iOS build {bn}, Android versionCode {vc})")
for rel in ["app.json", "android/app/build.gradle", *plists]:
    print(f"  updated {rel}")
PYEOF