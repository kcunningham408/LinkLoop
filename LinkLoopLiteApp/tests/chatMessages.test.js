'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../services/chatMessages.js'), 'utf8');
const { mergeChatMessages } = new Function(
  `${source.replace(/^export\s+/gm, '')}\nreturn { mergeChatMessages };`
)();

test('refresh keeps older history and unsent messages without duplicating fetched messages', () => {
  const older = { _id: 'older', createdAt: '2026-01-01T10:00:00Z' };
  const current = { _id: 'current', createdAt: '2026-01-01T11:00:00Z', text: 'old' };
  const pending = { _id: 'temp', createdAt: '2026-01-01T12:00:00Z', _failed: true };
  const refreshed = { ...current, text: 'updated' };
  const newer = { _id: 'newer', createdAt: '2026-01-01T11:30:00Z' };

  assert.deepEqual(mergeChatMessages([older, current, pending], [refreshed, newer]), [
    older, refreshed, newer, pending,
  ]);
});

test('older pages merge into a reverse-ordered group without duplicate messages', () => {
  const first = { _id: '1', createdAt: '2026-01-01T10:00:00Z' };
  const second = { _id: '2', createdAt: '2026-01-01T11:00:00Z' };
  const third = { _id: '3', createdAt: '2026-01-01T12:00:00Z' };
  assert.deepEqual(mergeChatMessages([third, second], [first, second]).reverse(), [third, second, first]);
});
