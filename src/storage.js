(function (root) {
  'use strict';

  const SETTINGS_KEY = 'settings';
  const VIDEO_KEY_PREFIX = 'v:';

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: true,
    muteDuringBlackout: false,
    showTimelineMarkers: true
  });

  function getExtApi() {
    if (typeof browser !== 'undefined' && browser && browser.storage) return browser;
    if (typeof chrome !== 'undefined' && chrome && chrome.storage) return chrome;
    return null;
  }

  function videoStorageKey(videoId) {
    return `${VIDEO_KEY_PREFIX}${videoId}`;
  }

  function normalizeSettings(raw) {
    if (!raw || typeof raw !== 'object') {
      return { ...DEFAULT_SETTINGS };
    }
    return {
      enabled: raw.enabled !== false,
      muteDuringBlackout: Boolean(raw.muteDuringBlackout),
      showTimelineMarkers: raw.showTimelineMarkers !== false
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

  async function loadVideoContext(videoId) {
    const ext = getExtApi();
    const Core = root.YTBlackoutCore;
    if (!ext || !videoId) {
      return { settings: { ...DEFAULT_SETTINGS }, ranges: [] };
    }
    const key = videoStorageKey(videoId);
    const data = await ext.storage.local.get([SETTINGS_KEY, key]);
    const rawRanges = data[key];
    return {
      settings: normalizeSettings(data[SETTINGS_KEY]),
      ranges: Core ? Core.sanitizeRanges(rawRanges) : Array.isArray(rawRanges) ? rawRanges : []
    };
  }

  async function saveVideoRanges(videoId, ranges) {
    const ext = getExtApi();
    const Core = root.YTBlackoutCore;
    if (!ext || !videoId) return [];
    const cleaned = Core ? Core.sanitizeRanges(ranges) : ranges;
    const key = videoStorageKey(videoId);
    if (cleaned.length === 0) {
      await ext.storage.local.remove(key);
    } else {
      await ext.storage.local.set({ [key]: cleaned });
    }
    return cleaned;
  }

  const api = {
    SETTINGS_KEY,
    DEFAULT_SETTINGS,
    getExtApi,
    videoStorageKey,
    normalizeSettings,
    loadSettings,
    saveSettings,
    loadVideoContext,
    saveVideoRanges
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.YTBlackoutStorage = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
