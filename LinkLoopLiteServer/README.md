# LinkLoop Lite Server — README

This is the Express + MongoDB backend for LinkLoop Lite. It serves API endpoints for authentication, users, glucose readings, care-circle features, and static pages (privacy/support/terms).

Local development
1. Copy environment example and set secure values:
```bash
cd LinkLoopLiteServer
cp .env.example .env
# Edit .env and set MONGODB_URI and JWT_SECRET
```

2. Install dependencies and seed demo user (optional):
```bash
npm install
npm run seed:demo
# -> prints demo credentials
```

3. Run server (development):
```bash
npm run dev
# default: listens on PORT from .env (5000 if not set)
```

Seed script
- `seedDemoUser.js` will create or update a demo user using `DEMO_USER_EMAIL` and `DEMO_USER_PASSWORD` from your `.env` (or defaults in `.env.example`).

Notes for App Store submission
- The server includes static privacy/support pages in `public/`. Deploy the server to make those URLs public and include them in App Store Connect.

Deployment guide (Render) available: `DEPLOY_RENDER.md` (instructions and sample `render.yaml` are included in the repo already).

Background sync jobs (started in `server.js` after Mongo connects)
- `jobs/dexcomSync.js` — Dexcom Share / Individual Access API glucose, every 3 min.
- `jobs/nightscoutSync.js` — Nightscout glucose.
- `jobs/tandemSync.js` — Tandem Source pump status, every 5 min, for users who stored credentials via `PUT /api/pump/tandem` (encrypted with `CREDENTIAL_ENCRYPTION_KEY`). Writes `PumpStatus` through `services/pumpStatusStore.js`, the same path the phone publish uses.
- `jobs/alertChecker.js`, `jobs/dailyJobs.js`, `jobs/glimmerDigestJob.js` — alerts, daily tasks, overnight digest.

Glucose ranges
- Reports (time in range, Loop Score, insights, weekly report, achievements, Circle stats) use the fixed 70–180 mg/dL target in `config/targetRange.js`.
- `settings.lowThreshold` / `highThreshold` are the user's ALERT thresholds only (40–120 / 120–300).
