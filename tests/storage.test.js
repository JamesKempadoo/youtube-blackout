const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../src/core.js');
const Storage = require('../src/storage.js');

function createMockBrowserStorage() {
  const store = new Map();
  return {
    store,
    storage: {
      local: {
        async get(keys) {
          const list = Array.isArray(keys) ? keys : [keys];
          const out = {};
          for (const k of list) {
            if (store.has(k)) out[k] = store.get(k);
          }
          return out;
        },
        async set(obj) {
          for (const [k, v] of Object.entries(obj)) {
            store.set(k, v);
          }
        },
        async remove(key) {
          store.delete(key);
        }
      }
    }
  };
}

test('normalizeSettings applies defaults safely', () => {
  assert.deepEqual(Storage.normalizeSettings(null), {
    enabled: true,
    muteDuringBlackout: false,
    showTimelineMarkers: true
  });
  assert.deepEqual(Storage.normalizeSettings({ enabled: false, showTimelineMarkers: false }), {
    enabled: false,
    muteDuringBlackout: false,
    showTimelineMarkers: false
  });
  assert.deepEqual(Storage.normalizeSettings({ muteDuringBlackout: 1 }), {
    enabled: true,
    muteDuringBlackout: true,
    showTimelineMarkers: true
  });
});

test('saveVideoRanges and loadVideoContext round-trip and clean up empty keys', async () => {
  const mock = createMockBrowserStorage();
  globalThis.browser = mock;
  globalThis.YTBlackoutCore = Core;

  try {
    await Storage.saveSettings({ enabled: true, muteDuringBlackout: true });
    const saved = await Storage.saveVideoRanges('dQw4w9WgXcQ', [
      { id: '2', start: 30, end: 40, enabled: true },
      { id: '1', start: 5, end: 10, label: '  flash ', enabled: true },
      { id: 'bad', start: 10, end: 5 }
    ]);

    assert.equal(saved.length, 2);
    assert.equal(saved[0].id, '1');
    assert.equal(saved[0].label, 'flash');

    const ctx = await Storage.loadVideoContext('dQw4w9WgXcQ');
    assert.deepEqual(ctx.settings, {
      enabled: true,
      muteDuringBlackout: true,
      showTimelineMarkers: true
    });
    assert.equal(ctx.ranges.length, 2);

    // Clearing all ranges removes the per-video storage key cleanly
    await Storage.saveVideoRanges('dQw4w9WgXcQ', []);
    assert.equal(mock.store.has('v:dQw4w9WgXcQ'), false);
  } finally {
    delete globalThis.browser;
    delete globalThis.YTBlackoutCore;
  }
});
