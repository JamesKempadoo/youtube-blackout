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
  assert.equal(Core.parseTimestamp(Infinity), null);
  assert.equal(Core.parseTimestamp(Core.MAX_SECONDS + 1), null);
});

test('formatTimestamp formats cleanly including sub-second zero padding and rollover', () => {
  assert.equal(Core.formatTimestamp(0), '0:00');
  assert.equal(Core.formatTimestamp(9), '0:09');
  assert.equal(Core.formatTimestamp(90), '1:30');
  assert.equal(Core.formatTimestamp(90.5), '1:30.5');
  assert.equal(Core.formatTimestamp(1.05), '0:01.05');
  assert.equal(Core.formatTimestamp(1.005), '0:01.005');
  assert.equal(Core.formatTimestamp(59.9999), '1:00');
  assert.equal(Core.formatTimestamp(3661), '1:01:01');
  assert.equal(Core.formatTimestamp(-5), '0:00');
});

test('extractVideoId supports watch, shorts, embed, live, nocookie, and youtu.be', () => {
  assert.equal(Core.extractVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(Core.extractVideoId('https://m.youtube.com/watch?t=10&v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(Core.extractVideoId('https://www.youtube.com/shorts/abcDEF_1234'), 'abcDEF_1234');
  assert.equal(Core.extractVideoId('https://www.youtube.com/embed/abcDEF-1234?autoplay=1'), 'abcDEF-1234');
  assert.equal(Core.extractVideoId('https://www.youtube-nocookie.com/embed/abcDEF-1234'), 'abcDEF-1234');
  assert.equal(Core.extractVideoId('https://www.youtube.com/live/xyz12345678'), 'xyz12345678');
  assert.equal(Core.extractVideoId('https://youtu.be/dQw4w9WgXcQ?si=test'), 'dQw4w9WgXcQ');
  assert.equal(Core.extractVideoId('https://www.youtube.com/'), null);
  assert.equal(Core.extractVideoId('https://example.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(Core.extractVideoId('not-a-url'), null);
});

test('sanitizeRanges filters malformed entries, trims labels, and sorts', () => {
  const cleaned = Core.sanitizeRanges([
    null,
    { start: 30, end: 20 },
    { start: -1, end: 5 },
    { start: NaN, end: 10 },
    { id: 'b', start: 20, end: 25, label: '  spoiler  ', enabled: false },
    { start: 5.1234, end: 10.5678, label: 'x'.repeat(100) }
  ]);
  assert.equal(cleaned.length, 2);
  assert.equal(cleaned[0].start, 5.123);
  assert.equal(cleaned[0].end, 10.568);
  assert.equal(cleaned[0].enabled, true);
  assert.equal(cleaned[0].label.length, Core.MAX_LABEL_LENGTH);
  assert.equal(cleaned[1].id, 'b');
  assert.equal(cleaned[1].label, 'spoiler');
  assert.equal(cleaned[1].enabled, false);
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

test('computeNextTimerDelayMs scales by playbackRate and clamps safely', () => {
  assert.equal(Core.computeNextTimerDelayMs(10, 15, 1), 5015);
  assert.equal(Core.computeNextTimerDelayMs(10, 15, 2), 2515);
  assert.equal(Core.computeNextTimerDelayMs(10, 15, 0.5), 10015);
  assert.equal(Core.computeNextTimerDelayMs(10, 15, 0), 5015); // fallback to 1x
  assert.equal(Core.computeNextTimerDelayMs(15, 14, 1), 10); // min clamp
  assert.equal(Core.computeNextTimerDelayMs(0, 1e9, 1), Core.MAX_TIMER_MS); // max clamp
  assert.equal(Core.computeNextTimerDelayMs(NaN, 10, 1), null);
});

test('parseBulkRanges parses multiple formats, bullets, colons, and reports bad lines', () => {
  const input = [
    '# comment line',
    '0:15 - 0:30 Flashing lights',
    '- 0:40 - 0:50: Bullet with colon',
    '• 1:05-1:20 — Bullet with em-dash',
    '2:00 to 2:15 Spoiler',
    '0, 5',
    'bad line here',
    '1:30 - 1:10 inverted'
  ].join('\n');

  const res = Core.parseBulkRanges(input);
  assert.equal(res.ranges.length, 5);
  assert.deepEqual(res.ranges[0], { start: 15, end: 30, label: 'Flashing lights' });
  assert.deepEqual(res.ranges[1], { start: 40, end: 50, label: 'Bullet with colon' });
  assert.deepEqual(res.ranges[2], { start: 65, end: 80, label: 'Bullet with em-dash' });
  assert.deepEqual(res.ranges[3], { start: 120, end: 135, label: 'Spoiler' });
  assert.deepEqual(res.ranges[4], { start: 0, end: 5 });
  assert.equal(res.errors.length, 2);
  assert.equal(res.errors[0].line, 7);
  assert.equal(res.errors[1].line, 8);
});

test('buildVisualMarkers clamps to duration and caps DOM count for huge interval sets', () => {
  assert.deepEqual(Core.buildVisualMarkers([[10, 20], [90, 150], [200, 220]], 100), [
    [10, 20],
    [90, 100]
  ]);
  assert.deepEqual(Core.buildVisualMarkers([[10, 20]], 0), []);

  const many = [];
  for (let i = 0; i < 1000; i++) {
    many.push([i * 2, i * 2 + 1]);
  }
  const visual = Core.buildVisualMarkers(many, 2000, 250);
  assert.ok(visual.length > 0 && visual.length <= 250);
});

test('formatRangesAsText round-trips cleanly with parseBulkRanges', () => {
  const original = [
    { start: 65, end: 80 },
    { start: 15, end: 30, label: 'Flashing lights' }
  ];
  const text = Core.formatRangesAsText(original);
  assert.equal(text, '0:15 - 0:30 Flashing lights\n1:05 - 1:20');

  const reparsed = Core.parseBulkRanges(text);
  assert.equal(reparsed.errors.length, 0);
  assert.deepEqual(reparsed.ranges, [
    { start: 15, end: 30, label: 'Flashing lights' },
    { start: 65, end: 80 }
  ]);
});

test('computeTotalDuration sums merged interval spans cleanly', () => {
  assert.equal(Core.computeTotalDuration([]), 0);
  assert.equal(Core.computeTotalDuration(null), 0);
  assert.equal(Core.computeTotalDuration([[10, 25], [60, 75.5]]), 30.5);
});
