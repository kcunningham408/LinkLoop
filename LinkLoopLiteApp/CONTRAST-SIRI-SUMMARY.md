# Contrast Lift & Siri Integration Summary

## Contrast & Visual Polish

### Global BlurView / Background Opacity Pass
A bulk regex pass was applied across all screen files to lift contrast across the entire app:

| Before | After |
|---|---|
| `BlurView intensity={25}` | `BlurView intensity={36}` |
| `BlurView intensity={20}` | `BlurView intensity={30}` |
| `rgba(15,31,64,0.85)` | `rgba(15,31,64,0.94)` |
| `rgba(255,255,255,0.08)` | `rgba(255,255,255,0.16)` |
| `rgba(255,255,255,0.10)` | `rgba(255,255,255,0.18)` |
| `rgba(255,255,255,0.06)` | `rgba(255,255,255,0.10)` |
| `rgba(255,255,255,0.04)` | `rgba(255,255,255,0.08)` |
| `rgba(255,255,255,0.30)` | `rgba(255,255,255,0.45)` |

### MessagesScreen Background Fix
The conversation list had a hardcoded `LinearGradient` with light colors (`#D4DFEE`, `#DCE6F2`, `#E7EEF7`) painting over the global dark background. This was removed so the screen now inherits the app-wide dark navy background like all other screens.

### Animated Background (App.js)
The static `LinearGradient` in `App.js` was converted to an `AnimatedBackground` component with two overlapping animated gradient overlays:
- **Teal-blue breathe**: opacity 0 → 0.22 → 0 over 10 seconds (teal/blue color shift)
- **Blue accent shift**: opacity 0 → 0.18 → 0 over 16 seconds (deep navy color shift)

Both loops run continuously, creating a slow living color-breathing effect behind all screens.

### GlassCard Float Animation (`components/GlassCard.js`)
The shared `GlassCard` component (used on CGM, CareCircle, Profile, Settings, Achievements, Alerts, Siri Shortcuts, and more) now has a continuous float animation:
- Each card floats up/down on a `translateY` loop: −4px → 0 → +2px → 0 over ~7.2 seconds
- A random phase offset (`Math.random() * 3000 ms`) is applied per card instance so cards don't all move in sync
- Optional `floatDelay` prop for explicit timing control
- Uses `useNativeDriver: true` for GPU-accelerated performance

### PulseDot Component (`components/PulseDot.js`)
New reusable animated status indicator component:
- **Core dot**: pulses scale 1 → 1.35 → 1 and opacity 1 → 0.7 → 1 over ~1.4 seconds
- **Ripple ring**: expands outward with fading opacity over 1.2 seconds, then repeats after a 0.6s pause
- Props: `color`, `size`, `style`
- Shadow/glow effect using `shadowColor` matching the dot color
- Uses `useNativeDriver: true`

### PulseDot Wired Into Screens
- **MessagesScreen**: Avatar status dot (previously a static `View`) replaced with `<PulseDot color="#00D4AA" size={10} />`
- **CareCircleScreen**: All three `avatarStatusDot` `View` elements (teal for warriors, blue for members) replaced with `<PulseDot>` in matching colors

---

## Siri Integration

### Architecture
LinkLoop uses **App Intents (iOS 16+)** — the modern replacement for legacy SiriKit. There is no Intents extension, no `.intentdefinition` file, and no `INInteraction` donation calls. App Intents surface automatically in Siri and the Shortcuts app without user setup.

### Two Registered App Intents (`watch-source/iPhone/LinkLoopShortcuts.swift`)

**`GetGlucoseIntent`** — "What's my glucose in LinkLoop?"
- Reads `latestGlucose`, `latestTrend`, `latestTimestamp`, `currentTIR`, `viewingName` from the App Group shared `UserDefaults`
- Returns a spoken response: *"Your glucose is 120 mg/dL and stable, as of 2 minutes ago. That's in range. Time in range today is 78%."*
- Supports role-aware responses (uses `viewingName` to say e.g. "Kevin's glucose" when in member/supporter mode)
- `openAppWhenRun = false` — answers inline without opening the app

**`LogGlucoseIntent`** — "Log 120 in LinkLoop"
- Accepts a `glucoseValue` parameter (validated 20–600 mg/dL)
- Writes `{ value, timestamp, source: "Siri" }` to `pendingSiriReadings` array in the App Group `UserDefaults`
- Confirms: *"Logged 120 mg/dL in LinkLoop."*
- `openAppWhenRun = false` — logs silently without opening the app

### Data Flow

```
Siri: "Log 120 in LinkLoop"
  → LogGlucoseIntent.perform()
  → Writes to UserDefaults["pendingSiriReadings"] (App Group: group.com.vibecmd.linkloop.shared)
  → User opens app → HomeScreen foreground focus
  → getPendingSiriReadings() [widgetBridge.js]
  → NativeModules.LinkLoopWidgetBridge.getPendingSiriReadings()
  → Reads + clears pendingSiriReadings from UserDefaults
  → glucoseAPI.addReading() called per pending entry
  → Reading committed to server
```

The widget data write path (`pushToWidget`) uses the same App Group container, so the latest glucose is always available to both `GetGlucoseIntent` and the Lock Screen / Home Screen widgets.

### Native iOS Configuration

| Item | Status |
|---|---|
| `com.apple.developer.siri` entitlement | ✅ `true` |
| `com.apple.security.application-groups` entitlement | ✅ `group.com.vibecmd.linkloop.shared` |
| `NSSiriUsageDescription` in Info.plist | ✅ Present |
| Config plugin (`withSiriShortcuts`) | ✅ Copies Swift source + sets entitlements at build time |
| `AppShortcutsProvider` registration | ✅ Both intents registered as App Shortcuts |

### widgetBridge.js Cleanup
Removed a dead code path that checked for `NativeModules.SharedGroupPreferences` (a package that was never installed). The iOS push path now goes directly to `NativeModules.LinkLoopWidgetBridge` — the correct native module injected by the config plugin.

### SiriShortcutsScreen
The screen is intentionally informational — it shows users the supported voice phrases grouped by role (warrior vs. member) and platform (iOS vs. Android). No programmatic shortcut donation is needed because App Intents register automatically as App Shortcuts.

---

## Files Changed

| File | Change |
|---|---|
| `App.js` | Added `AnimatedBackground` component with two breathing gradient overlays |
| `components/GlassCard.js` | Added float animation with random phase per card instance |
| `components/PulseDot.js` | **New file** — reusable pulsing status dot with ripple ring |
| `screens/MessagesScreen.js` | Replaced static status dot with `PulseDot`; removed stale light gradient |
| `screens/CareCircleScreen.js` | Replaced all three static status dots with `PulseDot` |
| `services/widgetBridge.js` | Removed dead `SharedGroupPreferences` path; direct `LinkLoopWidgetBridge` call only |
| All screen files | Bulk BlurView intensity + rgba opacity contrast lift |
