# LinkLoop — App Store Submission Notes

> Corrected 2026-10-18: app name, bundle ID, version, and server URLs below now match app.json and the live server. Earlier versions of this doc had all four wrong. The demo account no longer has a default password (see Demo section).

This document collects values and instructions you can copy into App Store Connect when you create the app and submit builds. It also includes steps we prepared in the repo to help with review (demo account seed, env example, and build hints).

--

Basic app values (from `app.json`)
- App name: LinkLoop
- Bundle identifier: com.vibecmd.linkloop
- Version: 2.0.0 (iOS build 212, Android versionCode 51)

Suggested SKU: linkloop-lite-001

Owner: kcunningham408

Description (short): Lightweight T1D glucose tracking with Care Circle sharing and AI-powered insights.

Support / Privacy / Terms URLs (server hosts static pages)
- Support URL: https://linkloop-9l3x.onrender.com/support
- Privacy Policy URL: https://linkloop-9l3x.onrender.com/privacy
- Terms URL: https://linkloop-9l3x.onrender.com/terms

If you don't yet have a deployed server, you can deploy `LinkLoopLiteServer/` (it serves the static pages in `public/`) or host the files elsewhere and update the URLs in App Store Connect.

Demo/Test Account for App Review
- We added a seeding script at `LinkLoopLiteServer/seedDemoUser.js` which reads `DEMO_USER_EMAIL` and `DEMO_USER_PASSWORD` from environment variables (see `.env.example`).
- Defaults used by the script:
  - email: demo@linkloop.test
  - password: none. DEMO_USER_PASSWORD must be set in the environment or the script exits without seeding (changed 2026-10-18; the old built-in default was removed).

Instructions for reviewers (example):
- Email: demo@linkloop.test
- Password: the value you set in DEMO_USER_PASSWORD when seeding (no default exists)
- Steps to exercise core flows: sign in → check Home → CGM → Care Circle → Insights → Profile

EAS build / submit notes
- `eas.json` exists in the project. Before automated submit, fill these fields in `LinkLoopLiteApp/eas.json` under `submit.production.ios`:
  - `appleId`: your Apple ID email (already set to `kcunningham408@gmail.com` in the file)
  - `ascAppId`: App Store Connect App ID (you get this after creating the app record in App Store Connect)
  - `appleTeamId`: your Apple Developer Team ID

Recommended EAS commands (once Apple account is configured):
```bash
# build (production profile)
eas build -p ios --profile production

# submit to App Store Connect
eas submit -p ios --profile production
```

Local dev / review steps
1. Set up server env: copy `LinkLoopLiteServer/.env.example` → `LinkLoopLiteServer/.env` and fill values.
2. Start MongoDB (locally or use a remote connection in `MONGODB_URI`).
3. Seed demo user (optional):
```bash
cd LinkLoopLiteServer
node seedDemoUser.js
```
4. Start server:
```bash
npm run dev
```
5. Start the app (in app folder):
```bash
cd ../LinkLoopLiteApp
npm install
expo start
```

Privacy & Data Collection (draft answers for App Store Connect)
- Data collected: Email or phone (account creation), user name, profile emoji, settings, and glucose readings (health data). Glucose data arrives from sources the user connects: Dexcom (Share sign-in or OAuth), the user's own Nightscout site, Apple Health import (opt-in), or manual entry. Auth tokens are stored on the device in the iOS Keychain / Android Keystore (SecureStore), not AsyncStorage.
- Data use: To provide app functionality: user authentication, storing and retrieving glucose readings, sharing with care circle members, and generating insights.
- Third-party services: Dexcom (glucose data, only when the user connects it), Nightscout (the user's own instance), Groq (AI insights and Ask Loop, only with the user's in-app consent; receives summarized glucose statistics and questions, never account credentials), Expo push notification service and Apple APNs (alert delivery), Render (server hosting). No advertising or analytics SDKs.
- Export Compliance: `ITSAppUsesNonExemptEncryption` is set to `false` in `app.json` → you claim no non-exempt encryption.

App Review notes to include when submitting:
- Provide demo credentials (above).
- Provide the URL to the privacy policy (see above) and confirm the app requires login.
- If you expect Apple to need additional access (e.g., HealthKit), add notes here (currently none).

Further actions you can ask me to do
- Fill `eas.json` placeholders with your Team ID and ASC App ID (when you have them).
- Add a small script to deploy `LinkLoopLiteServer` to a hosting provider and point privacy/support URLs to it.
- Create screenshot templates and a checklist for capturing required device sizes.

--

File locations created/updated by me:
- `LinkLoopLiteServer/.env.example` — example env file
- `LinkLoopLiteServer/seedDemoUser.js` — simple node script to seed/update a demo user
- `LinkLoopLiteApp/APP_STORE_SUBMISSION.md` — this document
