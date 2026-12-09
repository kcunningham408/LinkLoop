#!/usr/bin/env bash
# Re-applies local patches to node_modules after `npm install`.
#
# react-native-health@1.19.0 targets React Native <= 0.75 and calls
# `[RCTCallableJSModules setBridge:]` plus assigns `self.callableJSModules`,
# both of which RN 0.86 (Expo SDK 57) removed from RCTEventEmitter.
# The patch drops the dead callableJSModules wiring — RCTEventEmitter sends
# events through its own `bridge` property.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGET="$APP_DIR/node_modules/react-native-health/RCTAppleHealthKit/RCTAppleHealthKit.m"

[ -f "$TARGET" ] || { echo "patch-node-modules: $TARGET not found — skipping"; exit 0; }

if ! grep -q "RCTCallableJSModules" "$TARGET"; then
  echo "patch-node-modules: react-native-health already patched"
  exit 0
fi

python3 - "$TARGET" <<'PYEOF'
import sys

path = sys.argv[1]
src = open(path).read()

old_method = """+ (RCTCallableJSModules *)sharedJsModule {
    static RCTCallableJSModules *sharedJsModule = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        sharedJsModule = [RCTCallableJSModules new];
    });
    return sharedJsModule;
}

"""
old_call = """    self.callableJSModules = [RCTAppleHealthKit sharedJsModule];
    [self.callableJSModules setBridge:self.bridge];
"""

if old_method in src:
    src = src.replace(old_method, "")
if old_call in src:
    src = src.replace(old_call, "")

open(path, "w").write(src)
print("patch-node-modules: patched react-native-health for RN 0.86")
PYEOF
