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
          if (keys === null || keys === undefined) {
            return Object.fromEntries(store.entries());
          }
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
        async remove(keys) {
          const list = Array.isArray(keys) ? keys : [keys];
          for (const k of list) {
            store.delete(k);
          }
        }
      }
    }
  };
}

test('normalizeSettings applies defaults safely', () => {
  assert.deepEqual(Storage.normalizeSettings(null), {
    enabled: true,
    muteDuringBlackout: false,
    showTimelineMarkers: true,
    retentionDays: 90
  });
  assert.deepEqual(Storage.normalizeSettings({ enabled: false, showTimelineMarkers: false, retentionDays: 30 }), {
    enabled: false,
    muteDuringBlackout: false,
    showTimelineMarkers: false,
    retentionDays: 30
  });
  assert.deepEqual(Storage.normalizeSettings({ muteDuringBlackout: 1, retentionDays: 999 }), {
    enabled: true,
    muteDuringBlackout: true,
    showTimelineMarkers: true,
    retentionDays: 90
  });
  assert.equal(Storage.normalizeSettings({ retentionDays: 0 }).retentionDays, 0);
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
      showTimelineMarkers: true,
      retentionDays: 90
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

test('draft persistence scopes by videoId and clears when empty', async () => {
  const mock = createMockBrowserStorage();
  globalThis.browser = mock;
  globalThis.YTBlackoutCore = Core;

  try {
    await Storage.saveDraft('dQw4w9WgXcQ', { start: '0:15', end: '', label: 'flash' });
    assert.deepEqual(await Storage.loadDraft('dQw4w9WgXcQ'), {
      videoId: 'dQw4w9WgXcQ',
      start: '0:15',
      end: '',
      label: 'flash'
    });
    assert.equal(await Storage.loadDraft('otherVideo1'), null);

    await Storage.saveDraft('dQw4w9WgXcQ', { start: '', end: '', label: '' });
    assert.equal(mock.store.has(Storage.DRAFT_KEY), false);

    await Storage.saveDraft('dQw4w9WgXcQ', { start: '1:00', end: '1:10', label: '' });
    await Storage.clearDraft();
    assert.equal(await Storage.loadDraft('dQw4w9WgXcQ'), null);
  } finally {
    delete globalThis.browser;
    delete globalThis.YTBlackoutCore;
  }
});

test('loadAllSavedVideos, deleteVideoData, and backup export/import round-trip cleanly', async () => {
  const mock = createMockBrowserStorage();
  globalThis.browser = mock;
  globalThis.YTBlackoutCore = Core;

  try {
    await Storage.saveSettings({ enabled: true, muteDuringBlackout: true, showTimelineMarkers: false });
    await Storage.saveVideoRanges('vidA1234567', [{ id: 'a1', start: 10, end: 20, label: 'strobe', enabled: true }]);
    await Storage.saveVideoTitle('vidA1234567', 'Beta Video');
    await Storage.saveVideoRanges('vidB1234567', [{ id: 'b1', start: 5, end: 15, enabled: true }]);
    await Storage.saveVideoTitle('vidB1234567', 'Alpha Video');

    const listed = await Storage.loadAllSavedVideos();
    assert.equal(listed.length, 2);
    assert.equal(listed[0].videoId, 'vidB1234567');
    assert.equal(listed[0].title, 'Alpha Video');
    assert.equal(listed[1].videoId, 'vidA1234567');

    const backup = await Storage.exportBackup();
    assert.equal(backup.version, 1);
    assert.equal(backup.settings.muteDuringBlackout, true);
    assert.equal(backup.videos.vidA1234567.title, 'Beta Video');
    assert.equal(backup.videos.vidA1234567.ranges.length, 1);

    await Storage.deleteVideoData('vidA1234567');
    assert.equal((await Storage.loadAllSavedVideos()).length, 1);

    // Restore from backup into fresh storage
    mock.store.clear();
    const res = await Storage.importBackup({
      ...backup,
      videos: {
        ...backup.videos,
        'bad id!': { title: 'Invalid', ranges: [{ start: 1, end: 2 }] }
      }
    });
    assert.equal(res.videoCount, 2);
    assert.equal(res.rangeCount, 2);

    const restored = await Storage.loadAllSavedVideos();
    assert.equal(restored.length, 2);
    assert.equal((await Storage.loadSettings()).showTimelineMarkers, false);

    await assert.rejects(() => Storage.importBackup(null), /Invalid backup/);
    await assert.rejects(() => Storage.importBackup({ videos: [] }), /Invalid backup/);

    // Clearing ranges via saveVideoRanges also cleans up orphaned titles key
    await Storage.saveVideoRanges('vidA1234567', []);
    await Storage.saveVideoRanges('vidB1234567', []);
    assert.equal(mock.store.has(Storage.TITLES_KEY), false);
  } finally {
    delete globalThis.browser;
    delete globalThis.YTBlackoutCore;
  }
});

test('Core.isValidVideoId and Core.createRangeId behave safely', () => {
  assert.equal(Core.isValidVideoId('dQw4w9WgXcQ'), true);
  assert.equal(Core.isValidVideoId('short'), false);
  assert.equal(Core.isValidVideoId('bad id!'), false);
  assert.equal(Core.isValidVideoId('__proto__'), false);
  assert.equal(Core.isValidVideoId('constructor'), false);
  assert.equal(Core.isValidVideoId('prototype'), false);

  const id1 = Core.createRangeId();
  const id2 = Core.createRangeId();
  assert.equal(typeof id1, 'string');
  assert.ok(id1.length >= 8);
  assert.notEqual(id1, id2);
});

test('pruneStaleVideos removes expired videos, seeds legacy entries, and respects Never', async () => {
  const mock = createMockBrowserStorage();
  globalThis.browser = mock;
  globalThis.YTBlackoutCore = Core;

  const DAY = 86400000;
  const now = 1700000000000;

  try {
    // Seed 3 videos: one expired (45d old), one fresh (5d old), one legacy (no lastUsed)
    mock.store.set('v:oldVid12345', [{ id: '1', start: 5, end: 10, enabled: true }]);
    mock.store.set('v:newVid12345', [{ id: '2', start: 5, end: 10, enabled: true }]);
    mock.store.set('v:legVid12345', [{ id: '3', start: 5, end: 10, enabled: true }]);
    mock.store.set(Storage.TITLES_KEY, { oldVid12345: 'Old', newVid12345: 'New', legVid12345: 'Legacy' });
    mock.store.set(Storage.LAST_USED_KEY, {
      oldVid12345: now - 45 * DAY,
      newVid12345: now - 5 * DAY
    });

    // retentionDays = 0 (Never) does nothing
    assert.equal(await Storage.pruneStaleVideos(0, now), 0);
    assert.equal(mock.store.has('v:oldVid12345'), true);

    // retentionDays = 30 prunes oldVid12345, keeps newVid12345, seeds legVid12345
    mock.store.set(Storage.TITLES_KEY, {
      oldVid12345: 'Old',
      newVid12345: 'New',
      legVid12345: 'Legacy',
      orphan12345: 'Orphaned'
    });
    mock.store.set(Storage.DRAFT_KEY, { videoId: 'oldVid12345', start: '0:05', end: '', label: '' });

    assert.equal(await Storage.pruneStaleVideos(30, now), 1);
    assert.equal(mock.store.has('v:oldVid12345'), false);
    assert.equal(mock.store.has('v:newVid12345'), true);
    assert.equal(mock.store.has('v:legVid12345'), true);
    assert.equal(mock.store.get(Storage.TITLES_KEY).oldVid12345, undefined);
    assert.equal(mock.store.get(Storage.TITLES_KEY).orphan12345, undefined);
    assert.equal(mock.store.get(Storage.LAST_USED_KEY).legVid12345, now);
    assert.equal(mock.store.has(Storage.DRAFT_KEY), false);

    // touchVideoLastUsed throttles redundant writes within 1 hour
    const t0 = now + 1000;
    await Storage.touchVideoLastUsed('newVid12345', t0);
    assert.equal(mock.store.get(Storage.LAST_USED_KEY).newVid12345, t0);
    await Storage.touchVideoLastUsed('newVid12345', t0 + 60000);
    assert.equal(mock.store.get(Storage.LAST_USED_KEY).newVid12345, t0);
    await Storage.touchVideoLastUsed('newVid12345', t0 + 3600001);
    assert.equal(mock.store.get(Storage.LAST_USED_KEY).newVid12345, t0 + 3600001);
  } finally {
    delete globalThis.browser;
    delete globalThis.YTBlackoutCore;
  }
});

test('clearAllVideos wipes all video keys and metadata while preserving settings', async () => {
  const mock = createMockBrowserStorage();
  globalThis.browser = mock;
  globalThis.YTBlackoutCore = Core;

  try {
    await Storage.saveSettings({ enabled: true, muteDuringBlackout: true, retentionDays: 30 });
    await Storage.saveVideoRanges('vid1_123456', [{ id: '1', start: 1, end: 2, enabled: true }]);
    await Storage.saveVideoTitle('vid1_123456', 'Video 1');
    await Storage.saveVideoRanges('vid2_123456', [{ id: '2', start: 3, end: 4, enabled: true }]);
    await Storage.saveDraft('vid1_123456', { start: '0:05', end: '', label: '' });

    const cleared = await Storage.clearAllVideos();
    assert.equal(cleared, 2);
    assert.equal((await Storage.loadAllSavedVideos()).length, 0);
    assert.equal(mock.store.has(Storage.TITLES_KEY), false);
    assert.equal(mock.store.has(Storage.LAST_USED_KEY), false);
    assert.equal(mock.store.has(Storage.DRAFT_KEY), false);

    // Settings remain intact
    const settings = await Storage.loadSettings();
    assert.equal(settings.muteDuringBlackout, true);
    assert.equal(settings.retentionDays, 30);
  } finally {
    delete globalThis.browser;
    delete globalThis.YTBlackoutCore;
  }
});
