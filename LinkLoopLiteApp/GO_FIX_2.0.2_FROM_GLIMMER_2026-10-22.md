# GO from Glimmer (2026-10-22): LinkLoop 2.0.2 rejection fix + Mood & Notes discoverability

Full brief (source of truth): ~/workspace/goals/linkloop-audit-and-overhaul/files/linkloop-2.0.2-rejection-and-review-fix-brief-2026-10-22.md (shared workspace).

Already done by Glimmer: plugins/withHealthKit/withHealthKit.js no longer sets the health-records entitlement (the Guideline 2.5.1 trigger). Verified in place.

Your steps:
1. App Store Connect: uncheck Health Records capability on the App ID (keep HealthKit on); regenerate profile if prompted.
2. expo prebuild; STOP unless ios/LinkLoop/LinkLoop.entitlements has NO com.apple.developer.healthkit.access key.
3. Mood & Notes discoverability per brief section 2 (Home + CGM entry points, note-only save, AskLoop answer fix).
4. Local build only (eas build --local), 2.0.2 build 217. Never resubmit 216.
5. Hand the IPA to Glimmer for the gate (scene manifest, glucose BG refresh, entitlements clean) before uploading.
