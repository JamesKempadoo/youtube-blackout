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
  assert.equal(Core.parseTimestamp('0:00:10.5'), 10.5);
  assert.equal(Core.parseTimestamp(12.3456), 12.346);
});

test('parseTimestamp rejects invalid inputs', () => {
  assert.equal(Core.parseTimestamp(''), null);
  assert.equal(Core.parseTimestamp('   '), null);
  assert.equal(Core.parseTimestamp('-5'), null);
  assert.equal(Core.parseTimestamp('1:60'), null);
  assert.equal(Core.parseTimestamp('1:60:00'), null);
  assert.equal(Core.parseTimestamp('abc'), null);
  assert.equal(Core.parseTimestamp('1:2:3:4'), null);
  assert.equal(Core.parseTimestamp(NaN), null);
});

test('formatTimestamp formats cleanly', () => {
  assert.equal(Core.formatTimestamp(0), '0:00');
  assert.equal(Core.formatTimestamp(9), '0:09');
  assert.equal(Core.formatTimestamp(90), '1:30');
  assert.equal(Core.formatTimestamp(90.5), '1:30.5');
  assert.equal(Core.formatTimestamp(3661), '1:01:01');
});

test('extractVideoId supports watch, shorts, embed, live, and youtu.be', () => {
  assert.equal(Core.extractVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(Core.extractVideoId('https://m.youtube.com/watch?t=10&v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(Core.extractVideoId('https://www.youtube.com/shorts/abcDEF_1234'), 'abcDEF_1234');
  assert.equal(Core.extractVideoId('https://www.youtube.com/embed/abcDEF-1234?autoplay=1'), 'abcDEF-1234');
  assert.equal(Core.extractVideoId('https://www.youtube.com/live/xyz12345678'), 'xyz12345678');
  assert.equal(Core.extractVideoId('https://youtu.be/dQw4w9WgXcQ?si=test'), 'dQw4w9WgXcQ');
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

test('evaluateState binary searches accurately and returns exact nextBoundary', () => {
  const intervals = [
    [10, 20],
    [35, 50],
    [100, 120]
  ];

  assert.deepEqual(Core.evaluateState(intervals, 0), { isBlackout: false, nextBoundary: 10 });
  assert.deepEqual(Core.evaluateState(intervals, 10), { isBlackout: true, nextBoundary: 20 });
  assert.deepEqual(Core.evaluateState(intervals, 19.99), { isBlackout: true, nextBoundary: 20 });
  assert.deepEqual(Core.evaluateState(intervals, 20), { isBlackout: false, nextBoundary: 35 });
  assert.deepEqual(Core.evaluateState(intervals, 42), { isBlackout: true, nextBoundary: 50 });
  assert.deepEqual(Core.evaluateState(intervals, 120), { isBlackout: false, nextBoundary: null });
  assert.deepEqual(Core.evaluateState(intervals, 500), { isBlackout: false, nextBoundary: null });
  assert.deepEqual(Core.evaluateState([], 10), { isBlackout: false, nextBoundary: null });
});

test('evaluateState handles large numbers of intervals efficiently', () => {
  const ranges = [];
  for (let i = 0; i < 5000; i++) {
    ranges.push({ start: i * 10, end: i * 10 + 4, enabled: true });
  }
  const merged = Core.mergeIntervals(ranges);
  assert.equal(merged.length, 5000);
  assert.deepEqual(Core.evaluateState(merged, 25002), { isBlackout: true, nextBoundary: 25004 });
  assert.deepEqual(Core.evaluateState(merged, 25006), { isBlackout: false, nextBoundary: 25010 });
});
