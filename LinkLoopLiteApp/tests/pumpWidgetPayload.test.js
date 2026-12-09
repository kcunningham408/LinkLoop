'use strict';
/** The pump summary sent to the Apple Watch complications. */
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'services', 'pump', 'pumpWidgetPayload.js'), 'utf8');
if (/^import\s/m.test(source)) throw new Error('pumpWidgetPayload.js must stay a pure module');
const module_ = { exports: {} };
new Function('module', `${source.replace(/^export\s+/gm, '')}\nmodule.exports = { buildPumpWidgetPayload };`)(module_);
const { buildPumpWidgetPayload } = module_.exports;

const NOW = Date.UTC(2026, 11, 3, 12, 0, 0);

const snapshot = {
  source: 'tandem',
  pumpModel: 'Tandem Mobi',
  batteryPercent: 62.4,
  iob: { units: 1.779793, timestamp: '2026-12-03T11:40:00Z' },
  basalRate: { unitsPerHour: 0.8512, timestamp: '2026-12-03T11:55:00Z' },
  controlIQ: { enabled: true, mode: 'Sleep', timestamp: '2026-12-03T11:00:00Z' },
  lastUploadAt: '2026-12-03T11:58:00Z',
  bolusEvents: [
    { timestamp: '2026-12-03T08:00:00Z', units: 3 },
    { timestamp: '2026-12-03T10:30:00Z', units: 4.5 },
    { timestamp: '2026-12-03T09:00:00Z', units: 2 },
  ],
};

describe('buildPumpWidgetPayload', () => {
  test('builds a compact display summary with epoch-second timestamps', () => {
    const p = buildPumpWidgetPayload(snapshot, NOW);
    assert.equal(p.model, 'Tandem Mobi');
    assert.equal(p.battery, 62);
    assert.equal(p.iob, 1.8);
    assert.equal(p.basal, 0.85);
    assert.equal(p.ciq, 'on');
    assert.equal(p.ciqMode, 'Sleep');
    assert.equal(p.lastBolus, 4.5);
    assert.equal(p.lastBolusAt, Date.UTC(2026, 11, 3, 10, 30) / 1000);
    assert.equal(p.uploadAt, Date.UTC(2026, 11, 3, 11, 58) / 1000);
    assert.equal(p.updatedAt, NOW / 1000);
  });

  test('missing values stay null so the widget can hide them', () => {
    const p = buildPumpWidgetPayload({ source: 'tandem', batteryPercent: null, bolusEvents: [] }, NOW);
    assert.equal(p.battery, null);
    assert.equal(p.iob, null);
    assert.equal(p.basal, null);
    assert.equal(p.ciq, null);
    assert.equal(p.lastBolus, null);
  });

  test('demo and empty snapshots never reach the watch', () => {
    assert.equal(buildPumpWidgetPayload({ ...snapshot, source: 'demo' }, NOW), null);
    assert.equal(buildPumpWidgetPayload(null, NOW), null);
  });

  test('carries no credential-shaped fields', () => {
    const keys = Object.keys(buildPumpWidgetPayload(snapshot, NOW)).join(' ');
    assert.ok(!/token|password|email/i.test(keys));
  });
});
