'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../src/core.js');

test('parseTimestamp handles seconds, MM:SS, HH:MM:SS, and decimals', () => {
  assert.equal(Core.parseTimestamp('0'), 0);
  assert.equal(Core.parseTimestamp('45'), 45);
  assert.equal(Core.parseTimestamp('90.5'), 90.5);
  assert.equal(Core.parseTimestamp('1:30'), 90);
  assert.equal(Core.parseTimestamp('01:05.25'), 65.25);
  assert.equal(Core.parseTimestamp('1:02:03'), 3723);
  assert.equal(Core.parseTimestamp('10:00:00.5'), 36000.5);
  assert.equal(Core.parseTimestamp(12.3456), 12.346);
});

test('parseTimestamp rejects invalid inputs', () => {
  assert.equal(Core.parseTimestamp(''), null);
  assert.equal(Core.parseTimestamp('   '), null);
  assert.equal(Core.parseTimestamp('-5'), null);
  assert.equal(Core.parseTimestamp('1:60'), null);
  assert.equal(Core.parseTimestamp('1:60:00'), null);
  assert.equal(Core.parseTimestamp('1:2:3:4'), null);
  assert.equal(Core.parseTimestamp('abc'), null);
  assert.equal(Core.parseTimestamp(NaN), null);
});

test('formatTimestamp formats cleanly', () => {
  assert.equal(Core.formatTimestamp(0), '0:00');
  assert.equal(Core.formatTimestamp(5), '0:05');
  assert.equal(Core.formatTimestamp(90), '1:30');
  assert.equal(Core.formatTimestamp(90.5), '1:30.5');
  assert.equal(Core.formatTimestamp(3723), '1:02:03');
});

test('extractVideoId supports watch, shorts, embed, live, and youtu.be URLs', () => {
  assert.equal(Core.extractVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(Core.extractVideoId('https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=42s'), 'dQw4w9WgXcQ');
  assert.equal(Core.extractVideoId('https://www.youtube.com/shorts/abc123XYZ_-'), 'abc123XYZ_-');
  assert.equal(Core.extractVideoId('https://www.youtube.com/embed/abc123XYZ_-?rel=0'), 'abc123XYZ_-');
  assert.equal(Core.extractVideoId('https://www.youtube.com/live/abc123XYZ_-'), 'abc123XYZ_-');
  assert.equal(Core.extractVideoId('https://youtu.be/dQw4w9WgXcQ?t=10'), 'dQw4w9WgXcQ');
  assert.equal(Core.extractVideoId('https://www.youtube.com/'), null);
  assert.equal(Core.extractVideoId('https://example.com/watch?v=dQw4w9WgXcQ'), null);
});

test('mergeIntervals sorts, merges overlapping/adjacent ranges, and skips disabled', () => {
  const merged = Core.mergeIntervals([
    { start: 30, end: 40, enabled: true },
    { start: 10, end: 20, enabled: true },
    { start: 15, end: 25, enabled: true },
    { start: 25, end: 28, enabled: true },
    { start: 50, end: 60, enabled: false },
    { start: 5, end: 5, enabled: true }
  ]);

  assert.deepEqual(merged, [
    [10, 28],
    [30, 40]
  ]);
});

test('evaluateState binary search returns exact blackout state and nextBoundary', () => {
  const merged = [
    [10, 20],
    [30, 45],
    [100, 120]
  ];

  assert.deepEqual(Core.evaluateState(merged, 0), { isBlackout: false, nextBoundary: 10 });
  assert.deepEqual(Core.evaluateState(merged, 10), { isBlackout: true, nextBoundary: 20 });
  assert.deepEqual(Core.evaluateState(merged, 19.99), { isBlackout: true, nextBoundary: 20 });
  assert.deepEqual(Core.evaluateState(merged, 20), { isBlackout: false, nextBoundary: 30 });
  assert.deepEqual(Core.evaluateState(merged, 35), { isBlackout: true, nextBoundary: 45 });
  assert.deepEqual(Core.evaluateState(merged, 120), { isBlackout: false, nextBoundary: null });
  assert.deepEqual(Core.evaluateState(merged, 500), { isBlackout: false, nextBoundary: null });
});

test('evaluateState scales cleanly to thousands of timestamps', () => {
  const many = [];
  for (let i = 0; i < 5000; i++) {
    many.push({ start: i * 10, end: i * 10 + 4, enabled: true });
  }
  const merged = Core.mergeIntervals(many);
  assert.equal(merged.length, 5000);
  assert.deepEqual(Core.evaluateState(merged, 25002), { isBlackout: true, nextBoundary: 25004 });
  assert.deepEqual(Core.evaluateState(merged, 25006), { isBlackout: false, nextBoundary: 25010 });
});
