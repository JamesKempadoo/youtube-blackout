(function (root) {
  'use strict';

  const SETTINGS_KEY = 'settings';
  const VIDEO_KEY_PREFIX = 'v:';
  const TITLES_KEY = 'titles';
  const LAST_USED_KEY = 'lastUsed';
  const DRAFT_KEY = 'draft';
  const MAX_TITLE_LENGTH = 120;
  const MAX_BACKUP_VIDEOS = 2000;
  const MAX_RANGES_PER_VIDEO = 5000;
  const VALID_RETENTION_DAYS = [0, 30, 90, 365];
  const MS_PER_DAY = 86400000;
  const TOUCH_THROTTLE_MS = 3600000;
  const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

  function hasOwn(obj, key) {
    return Boolean(obj) && Object.prototype.hasOwnProperty.call(obj, key);
  }

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    muteDuringBlackout: false,
    showTimelineMarkers: true,
    retentionDays: 90
  });

  function getExtApi() {
    if (typeof browser !== 'undefined' && browser && browser.storage) return browser;
    if (typeof chrome !== 'undefined' && chrome && chrome.storage) return chrome;
    return null;
  }

  function videoStorageKey(videoId) {
    return `${VIDEO_KEY_PREFIX}${videoId}`;
  }

  function normalizeRetentionDays(val) {
    const num = Number(val);
    if (VALID_RETENTION_DAYS.includes(num)) return num;
    return DEFAULT_SETTINGS.retentionDays;
  }

  function normalizeSettings(raw) {
    if (!raw || typeof raw !== 'object') {
      return { ...DEFAULT_SETTINGS };
    }
    return {
      enabled: raw.enabled !== false,
      muteDuringBlackout: Boolean(raw.muteDuringBlackout),
      showTimelineMarkers: raw.showTimelineMarkers !== false,
      retentionDays:
        raw.retentionDays === undefined ? DEFAULT_SETTINGS.retentionDays : normalizeRetentionDays(raw.retentionDays)
    };
  }

  async function loadSettings() {
    const ext = getExtApi();
    if (!ext) return { ...DEFAULT_SETTINGS };
    const data = await ext.storage.local.get(SETTINGS_KEY);
    return normalizeSettings(data[SETTINGS_KEY]);
  }

  async function saveSettings(settings) {
    const ext = getExtApi();
    if (!ext) return;
    await ext.storage.local.set({ [SETTINGS_KEY]: normalizeSettings(settings) });
  }

  function isValidVideoId(videoId) {
    const Core = root.YTBlackoutCore;
    if (Core && typeof Core.isValidVideoId === 'function') {
      return Core.isValidVideoId(videoId);
    }
    return typeof videoId === 'string' && !RESERVED_KEYS.has(videoId) && /^[A-Za-z0-9_-]{6,20}$/.test(videoId);
  }

  function sanitizeRawRanges(rawRanges) {
    const Core = root.YTBlackoutCore;
    return Core ? Core.sanitizeRanges(rawRanges) : Array.isArray(rawRanges) ? rawRanges : [];
  }

  function collectSavedVideos(all) {
    const titles = all[TITLES_KEY] && typeof all[TITLES_KEY] === 'object' ? all[TITLES_KEY] : {};
    const lastUsedMap = all[LAST_USED_KEY] && typeof all[LAST_USED_KEY] === 'object' ? all[LAST_USED_KEY] : {};
    const videos = [];

    for (const key of Object.keys(all)) {
      if (!key.startsWith(VIDEO_KEY_PREFIX)) continue;
      const videoId = key.slice(VIDEO_KEY_PREFIX.length);
      if (!isValidVideoId(videoId)) continue;
      const ranges = sanitizeRawRanges(all[key]);
      if (ranges.length === 0) continue;
      const ts = typeof lastUsedMap[videoId] === 'number' && Number.isFinite(lastUsedMap[videoId])
        ? lastUsedMap[videoId]
        : null;
      videos.push({
        videoId,
        title: typeof titles[videoId] === 'string' ? titles[videoId] : '',
        lastUsed: ts,
        ranges
      });
    }

    videos.sort((a, b) => (b.lastUsed || 0) - (a.lastUsed || 0) || (a.title || a.videoId).localeCompare(b.title || b.videoId));
    return videos;
  }

  async function removeVideoMeta(ext, videoId) {
    const data = await ext.storage.local.get([TITLES_KEY, LAST_USED_KEY]);
    const toSet = {};
    const toRemove = [];

    if (data[TITLES_KEY] && typeof data[TITLES_KEY] === 'object' && hasOwn(data[TITLES_KEY], videoId)) {
      const titles = { ...data[TITLES_KEY] };
      delete titles[videoId];
      if (Object.keys(titles).length === 0) {
        toRemove.push(TITLES_KEY);
      } else {
        toSet[TITLES_KEY] = titles;
      }
    }

    if (data[LAST_USED_KEY] && typeof data[LAST_USED_KEY] === 'object' && hasOwn(data[LAST_USED_KEY], videoId)) {
      const lastUsed = { ...data[LAST_USED_KEY] };
      delete lastUsed[videoId];
      if (Object.keys(lastUsed).length === 0) {
        toRemove.push(LAST_USED_KEY);
      } else {
        toSet[LAST_USED_KEY] = lastUsed;
      }
    }

    if (Object.keys(toSet).length > 0) {
      await ext.storage.local.set(toSet);
    }
    if (toRemove.length > 0) {
      await ext.storage.local.remove(toRemove);
    }
  }

  async function touchVideoLastUsed(videoId, nowMs) {
    const ext = getExtApi();
    if (!ext || !isValidVideoId(videoId)) return;
    const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
    const data = await ext.storage.local.get(LAST_USED_KEY);
    const map = data[LAST_USED_KEY] && typeof data[LAST_USED_KEY] === 'object' ? { ...data[LAST_USED_KEY] } : {};
    // Throttle redundant writes within 1 hour for the same video
    if (typeof map[videoId] === 'number' && now - map[videoId] < TOUCH_THROTTLE_MS && now >= map[videoId]) {
      return;
    }
    map[videoId] = now;
    await ext.storage.local.set({ [LAST_USED_KEY]: map });
  }

  async function loadVideoContext(videoId) {
    const ext = getExtApi();
    if (!ext || !videoId) {
      return { settings: { ...DEFAULT_SETTINGS }, ranges: [] };
    }
    const key = videoStorageKey(videoId);
    const data = await ext.storage.local.get([SETTINGS_KEY, key]);
    return {
      settings: normalizeSettings(data[SETTINGS_KEY]),
      ranges: sanitizeRawRanges(data[key])
    };
  }

  async function saveVideoRanges(videoId, ranges) {
    const ext = getExtApi();
    if (!ext || !videoId) return [];
    const cleaned = sanitizeRawRanges(ranges);
    const key = videoStorageKey(videoId);
    if (cleaned.length === 0) {
      await ext.storage.local.remove(key);
      await removeVideoMeta(ext, videoId);
    } else {
      await ext.storage.local.set({ [key]: cleaned });
      await touchVideoLastUsed(videoId);
    }
    return cleaned;
  }

  async function saveVideoTitle(videoId, title) {
    const ext = getExtApi();
    if (!ext || !videoId || typeof title !== 'string') return;
    const trimmed = title.trim().slice(0, MAX_TITLE_LENGTH);
    if (!trimmed) return;
    const data = await ext.storage.local.get(TITLES_KEY);
    const titles = data[TITLES_KEY] && typeof data[TITLES_KEY] === 'object' ? { ...data[TITLES_KEY] } : {};
    if (titles[videoId] === trimmed) return;
    titles[videoId] = trimmed;
    await ext.storage.local.set({ [TITLES_KEY]: titles });
  }

  async function loadDraft(videoId) {
    const ext = getExtApi();
    if (!ext || !videoId) return null;
    const data = await ext.storage.local.get(DRAFT_KEY);
    const draft = data[DRAFT_KEY];
    if (!draft || typeof draft !== 'object' || draft.videoId !== videoId) return null;
    return {
      videoId,
      start: typeof draft.start === 'string' ? draft.start : '',
      end: typeof draft.end === 'string' ? draft.end : '',
      label: typeof draft.label === 'string' ? draft.label : ''
    };
  }

  async function saveDraft(videoId, draft) {
    const ext = getExtApi();
    if (!ext || !videoId) return;
    const start = typeof draft?.start === 'string' ? draft.start : '';
    const end = typeof draft?.end === 'string' ? draft.end : '';
    const label = typeof draft?.label === 'string' ? draft.label : '';
    if (!start && !end && !label) {
      await ext.storage.local.remove(DRAFT_KEY);
      return;
    }
    await ext.storage.local.set({
      [DRAFT_KEY]: { videoId, start, end, label }
    });
  }

  async function clearDraft() {
    const ext = getExtApi();
    if (!ext) return;
    await ext.storage.local.remove(DRAFT_KEY);
  }

  async function loadAllSavedVideos() {
    const ext = getExtApi();
    if (!ext) return [];
    const all = await ext.storage.local.get(null);
    return collectSavedVideos(all);
  }

  async function deleteVideoData(videoId) {
    const ext = getExtApi();
    if (!ext || !videoId) return;
    await ext.storage.local.remove(videoStorageKey(videoId));
    await removeVideoMeta(ext, videoId);
  }

  async function clearAllVideos() {
    const ext = getExtApi();
    if (!ext) return 0;
    const all = await ext.storage.local.get(null);
    const keysToRemove = [];
    let removedCount = 0;

    for (const key of Object.keys(all)) {
      if (key.startsWith(VIDEO_KEY_PREFIX)) {
        keysToRemove.push(key);
        removedCount++;
      }
    }
    if (TITLES_KEY in all) keysToRemove.push(TITLES_KEY);
    if (LAST_USED_KEY in all) keysToRemove.push(LAST_USED_KEY);
    if (DRAFT_KEY in all) keysToRemove.push(DRAFT_KEY);

    if (keysToRemove.length > 0) {
      await ext.storage.local.remove(keysToRemove);
    }
    return removedCount;
  }

  async function pruneStaleVideos(retentionDays, nowMs) {
    const ext = getExtApi();
    const days = normalizeRetentionDays(retentionDays);
    if (!ext || days <= 0) return 0;

    const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
    const cutoff = now - days * MS_PER_DAY;
    const all = await ext.storage.local.get(null);
    const titles = all[TITLES_KEY] && typeof all[TITLES_KEY] === 'object' ? { ...all[TITLES_KEY] } : {};
    const lastUsed = all[LAST_USED_KEY] && typeof all[LAST_USED_KEY] === 'object' ? { ...all[LAST_USED_KEY] } : {};

    const keysToRemove = [];
    const survivingIds = new Set();
    let prunedCount = 0;
    let titlesChanged = false;
    let lastUsedChanged = false;

    for (const key of Object.keys(all)) {
      if (!key.startsWith(VIDEO_KEY_PREFIX)) continue;
      const videoId = key.slice(VIDEO_KEY_PREFIX.length);
      if (!isValidVideoId(videoId)) continue;

      const ts = lastUsed[videoId];
      if (typeof ts !== 'number' || !Number.isFinite(ts)) {
        // Legacy entry without lastUsed timestamp: seed with now so existing data isn't unexpectedly deleted
        lastUsed[videoId] = now;
        lastUsedChanged = true;
        survivingIds.add(videoId);
        continue;
      }

      if (ts < cutoff) {
        keysToRemove.push(key);
        prunedCount++;
        if (hasOwn(titles, videoId)) {
          delete titles[videoId];
          titlesChanged = true;
        }
        delete lastUsed[videoId];
        lastUsedChanged = true;
      } else {
        survivingIds.add(videoId);
      }
    }

    // Also remove orphaned metadata entries whose v:<videoId> key no longer exists
    for (const vid of Object.keys(titles)) {
      if (!survivingIds.has(vid)) {
        delete titles[vid];
        titlesChanged = true;
      }
    }
    for (const vid of Object.keys(lastUsed)) {
      if (!survivingIds.has(vid)) {
        delete lastUsed[vid];
        lastUsedChanged = true;
      }
    }

    const draft = all[DRAFT_KEY];
    if (draft && typeof draft === 'object' && draft.videoId && !survivingIds.has(draft.videoId) && prunedCount > 0) {
      if (keysToRemove.includes(videoStorageKey(draft.videoId))) {
        keysToRemove.push(DRAFT_KEY);
      }
    }

    const toSet = {};
    if (titlesChanged) {
      if (Object.keys(titles).length === 0) {
        keysToRemove.push(TITLES_KEY);
      } else {
        toSet[TITLES_KEY] = titles;
      }
    }
    if (lastUsedChanged) {
      if (Object.keys(lastUsed).length === 0) {
        keysToRemove.push(LAST_USED_KEY);
      } else {
        toSet[LAST_USED_KEY] = lastUsed;
      }
    }

    if (keysToRemove.length > 0) {
      await ext.storage.local.remove(keysToRemove);
    }
    if (Object.keys(toSet).length > 0) {
      await ext.storage.local.set(toSet);
    }
    return prunedCount;
  }

  async function exportBackup() {
    const ext = getExtApi();
    if (!ext) return { version: 1, settings: { ...DEFAULT_SETTINGS }, videos: {} };
    const all = await ext.storage.local.get(null);
    const saved = collectSavedVideos(all);
    const videos = {};
    for (let i = 0; i < saved.length; i++) {
      videos[saved[i].videoId] = {
        title: saved[i].title,
        ranges: saved[i].ranges
      };
    }

    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: normalizeSettings(all[SETTINGS_KEY]),
      videos
    };
  }

  async function importBackup(payload) {
    const ext = getExtApi();
    if (
      !ext ||
      !payload ||
      typeof payload !== 'object' ||
      !payload.videos ||
      typeof payload.videos !== 'object' ||
      Array.isArray(payload.videos)
    ) {
      throw new Error('Invalid backup file format.');
    }

    const toSet = {};
    const existing = await ext.storage.local.get([TITLES_KEY, LAST_USED_KEY]);
    const titles = existing[TITLES_KEY] && typeof existing[TITLES_KEY] === 'object' ? { ...existing[TITLES_KEY] } : {};
    const lastUsed =
      existing[LAST_USED_KEY] && typeof existing[LAST_USED_KEY] === 'object' ? { ...existing[LAST_USED_KEY] } : {};
    const now = Date.now();
    let titlesChanged = false;
    let lastUsedChanged = false;
    let videoCount = 0;
    let rangeCount = 0;

    if (payload.settings && typeof payload.settings === 'object' && !Array.isArray(payload.settings)) {
      toSet[SETTINGS_KEY] = normalizeSettings(payload.settings);
    }

    for (const [videoId, entry] of Object.entries(payload.videos)) {
      if (videoCount >= MAX_BACKUP_VIDEOS) break;
      if (!isValidVideoId(videoId)) continue;
      const rawRanges = Array.isArray(entry) ? entry : entry && Array.isArray(entry.ranges) ? entry.ranges : null;
      if (!rawRanges) continue;
      const cleaned = sanitizeRawRanges(rawRanges.slice(0, MAX_RANGES_PER_VIDEO));
      if (cleaned.length === 0) continue;
      toSet[videoStorageKey(videoId)] = cleaned;
      lastUsed[videoId] = now;
      lastUsedChanged = true;
      if (entry && typeof entry.title === 'string' && entry.title.trim()) {
        const nextTitle = entry.title.trim().slice(0, MAX_TITLE_LENGTH);
        if (titles[videoId] !== nextTitle) {
          titles[videoId] = nextTitle;
          titlesChanged = true;
        }
      }
      videoCount++;
      rangeCount += cleaned.length;
    }

    if (titlesChanged) {
      toSet[TITLES_KEY] = titles;
    }
    if (lastUsedChanged) {
      toSet[LAST_USED_KEY] = lastUsed;
    }

    if (Object.keys(toSet).length > 0) {
      await ext.storage.local.set(toSet);
    }

    return { videoCount, rangeCount };
  }

  const api = {
    SETTINGS_KEY,
    VIDEO_KEY_PREFIX,
    TITLES_KEY,
    LAST_USED_KEY,
    DRAFT_KEY,
    DEFAULT_SETTINGS,
    VALID_RETENTION_DAYS,
    getExtApi,
    videoStorageKey,
    normalizeSettings,
    loadSettings,
    saveSettings,
    loadVideoContext,
    saveVideoRanges,
    saveVideoTitle,
    touchVideoLastUsed,
    loadDraft,
    saveDraft,
    clearDraft,
    loadAllSavedVideos,
    deleteVideoData,
    clearAllVideos,
    pruneStaleVideos,
    exportBackup,
    importBackup
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.YTBlackoutStorage = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
