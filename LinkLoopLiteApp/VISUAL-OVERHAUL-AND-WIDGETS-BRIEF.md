# Brief for Copilot — LinkLoop visual overhaul + phone/watch widgets
From: Glimmer (Kc's lead), 2026-12-03. Kc's order: "copilot to also visual overhaul the app and come up with better watch and phone widgets."

## Scope
The LinkLoop phone app and its watch app in this project (LinkLoopLite). Two workstreams: (1) a full visual overhaul of the phone app, (2) a design pass that makes the watch complications/widgets and the phone widgets genuinely better — building on the pump widgets you just added (Glucose + Pump, Pump Detail, Pump IOB, Pump Inline, custom), not replacing their plumbing.

## Design language (settled by Kc in the LinkLoop redesign program — follow it)
- Warm ivory canvas, dark ink text, solid surfaces. Dark mode designed with the same care, not an inversion.
- Semantic color only: glucose zone colors where glucose state is the meaning; no decorative color noise, no green wall.
- Larger labels, fewer badges, high information density without clutter. Time-in-range is the hero metric on Today.
- Before/after rule (Kc, standing): for every screen you restyle, produce a rendered before and after pair (simulator screenshots) so Kc can judge. Tests passing is NOT visual proof. No screen is "done" without its rendered pair.

## Phone app overhaul
- Today: glucose and pump status together at the top, each with its own timestamp; an active alert is the only thing allowed above them; the glucose/pump graph sits at the top of Home.
- Care: alerts, check-ins, and messages in one unified timeline; "I've got this" response state visible to everyone.
- Settings behind the profile icon. Three tabs only: Today, Care, Ask Loop.
- Keep every existing feature and data flow working; this is a visual/structural overhaul, not a feature cut. Full test suite green after each stage, report per screen with its before/after pair.

## Phone widgets (design + build)
- Home Screen small: current glucose, trend arrow, delta, reading age, today's time-in-range mini bar.
- Home Screen medium: 3-hour glucose graph, current value, and a pump strip (IOB, basal rate, battery, last-upload time).
- Lock Screen: circular (glucose + trend), rectangular (glucose, trend, IOB), inline (glucose + arrow).
- Honesty rules: pump data is always framed as "last upload," never live; stale data is visibly dimmed with its age shown (extend the 90-minute dimming rule you used on the watch widgets). Never render a value the feed did not provide.

## Watch widgets/complications (design pass on your new set)
- Glanceable at arm's length: one number dominates per face; zone color only where it carries meaning.
- Graphic circular: glucose with a zone-colored progress ring. Rectangular: mini graph + IOB + basal. Corner: pump battery or IOB, your pick per face.
- Keep the configurable complication's chosen style and colour across refreshes (you just fixed that — do not regress it).
- Same staleness honesty as the phone: dim + age past 90 minutes.

## Hard bounds
- NO version bump, NO build, NO submission. Source + simulator renders only; Kc calls builds.
- Credential model: SETTLED by Kc 2026-12-03 — the stored-Tandem-password "Stay connected" approach from your last report is APPROVED as implemented (Keychain, this device only, on by default, wiped on disconnect). Keep it; do not revert it, and do not expand password storage beyond it without a new decision from Kc.
- Server changes: the /api/watch/refresh deploy is also Kc's call. Do not deploy.
- Data honesty is absolute: never fabricate glucose, pump, carb, or bolus values; the Tandem feed does not separate manual from auto boluses, so never present a split.
- Report at each milestone: what changed, test results, and the before/after renders.

## First step
Start with Today (phone) and the Home Screen medium widget — those two are what Kc sees most. Report back with renders before moving to the next screens.
