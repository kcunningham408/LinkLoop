'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadBridge(platform, nativeModules) {
  const source = fs.readFileSync(path.join(__dirname, '..', 'services', 'widgetBridge.js'), 'utf8')
    .replace(/^import .*;\s*$/gm, '')
    .replace(/^export default .*;\s*$/gm, '')
    .replace(/^export\s+/gm, '');
  return new Function('NativeModules', 'Platform', 'getCachedUser', 'buildPumpWidgetPayload',
    `${source}\nreturn { pushToWidget };`)(
    nativeModules, { OS: platform }, async () => null, () => null
  );
}

test('invalid reading times do not overwrite widgets or reach the watch', async () => {
  const writes = [];
  const widget = {
    pushGlucose: async (...args) => { writes.push(args); },
    pushGlucoseToWatch: async (...args) => { writes.push(args); },
    reloadTimelines: () => { writes.push('reload'); },
  };
  const { pushToWidget } = loadBridge('ios', { LinkLoopWidgetBridge: widget });
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    for (const timestamp of [undefined, null, 0, -1, NaN, Infinity]) {
      await pushToWidget({ value: 142, timestamp });
    }
  } finally {
    console.warn = originalWarn;
  }
  assert.deepEqual(writes, []);

  await pushToWidget({ value: 142, timestamp: 1796387696, lowThreshold: 70, highThreshold: 180 });
  assert.equal(writes.length, 3);
  assert.equal(writes[0][2], 1796387696);
  assert.equal(writes[1][2], 1796387696);
  assert.equal(writes[2], 'reload');
});

test('invalid reading times do not overwrite Android assistant data', async () => {
  let writes = 0;
  const { pushToWidget } = loadBridge('android', {
    LinkLoopAssistant: { pushGlucose: async () => { writes++; } },
  });
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    await pushToWidget({ value: 142 });
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(writes, 0);
  await pushToWidget({ value: 142, timestamp: 1796387696 });
  assert.equal(writes, 1);
});
