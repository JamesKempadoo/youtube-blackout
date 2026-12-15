(function () {
  'use strict';

  const ext = typeof browser !== 'undefined' ? browser : chrome;
  const Core = globalThis.YTBlackoutCore;
  if (!Core) return;

  const OVERLAY_ID = 'yt-blackout-overlay';
  const SETTINGS_KEY = 'settings';
  const MAX_TIMER_MS = 2147483647;

  let currentVideoId = null;
  let videoEl = null;
  let overlayEl = null;
  let mergedIntervals = [];
  let settings = { enabled: true, muteDuringBlackout: false };
  let isBlackedOut = false;
  let didWeMute = false;
  let boundaryTimer = null;
  let attachRetryTimer = null;
  let timeUpdateAttached = false;

  function videoStorageKey(videoId) {
    return `v:${videoId}`;
  }

  function clearTimers() {
    if (boundaryTimer !== null) {
      clearTimeout(boundaryTimer);
      boundaryTimer = null;
    }
    if (attachRetryTimer !== null) {
      clearTimeout(attachRetryTimer);
      attachRetryTimer = null;
    }
  }

  function findActiveVideo() {
    if (location.pathname.startsWith('/shorts/')) {
      const shortsVideo = document.querySelector('ytd-reel-video-renderer[is-active] video.html5-main-video');
      if (shortsVideo) return shortsVideo;
    }
    return document.querySelector('video.html5-main-video') || document.querySelector('video');
  }

  function ensureOverlay(video) {
    if (!video) return null;
    const container = video.closest('.html5-video-player') || video.parentElement;
    if (!container) return null;

    if (overlayEl && overlayEl.parentElement === container) {
      return overlayEl;
    }

    if (overlayEl && overlayEl.parentElement) {
      overlayEl.remove();
    }

    let existing = container.querySelector(`#${OVERLAY_ID}`);
    if (!existing) {
      existing = document.createElement('div');
      existing.id = OVERLAY_ID;
      existing.setAttribute('aria-hidden', 'true');
      container.appendChild(existing);
    }

    overlayEl = existing;
    return overlayEl;
  }

  function removeOverlay() {
    if (overlayEl && overlayEl.parentElement) {
      overlayEl.remove();
    }
    overlayEl = null;
  }

  function setBlackout(active) {
    if (active === isBlackedOut) return;
    isBlackedOut = active;

    if (active) {
      const el = ensureOverlay(videoEl);
      if (el) el.classList.add('yt-blackout-active');

      if (settings.muteDuringBlackout && videoEl && !videoEl.muted) {
        videoEl.muted = true;
        didWeMute = true;
      }
    } else {
      if (overlayEl) overlayEl.classList.remove('yt-blackout-active');

      if (didWeMute && videoEl) {
        videoEl.muted = false;
        didWeMute = false;
      }
    }
  }

  function updateTimeUpdateListener() {
    if (!videoEl) return;
    const shouldAttach = settings.enabled && mergedIntervals.length > 0;
    if (shouldAttach && !timeUpdateAttached) {
      videoEl.addEventListener('timeupdate', syncBlackout, { passive: true });
      timeUpdateAttached = true;
    } else if (!shouldAttach && timeUpdateAttached) {
      videoEl.removeEventListener('timeupdate', syncBlackout);
      timeUpdateAttached = false;
    }
  }

  function syncBlackout() {
    if (boundaryTimer !== null) {
      clearTimeout(boundaryTimer);
      boundaryTimer = null;
    }

    if (!settings.enabled || mergedIntervals.length === 0 || !videoEl) {
      setBlackout(false);
      return;
    }

    const now = videoEl.currentTime;
    const { isBlackout, nextBoundary } = Core.evaluateState(mergedIntervals, now);
    setBlackout(isBlackout);

    if (!videoEl.paused && !videoEl.ended && nextBoundary !== null) {
      const rate = videoEl.playbackRate > 0 ? videoEl.playbackRate : 1;
      const delayMs = ((nextBoundary - now) / rate) * 1000;
      const clamped = Math.max(10, Math.min(Math.ceil(delayMs) + 15, MAX_TIMER_MS));
      boundaryTimer = setTimeout(syncBlackout, clamped);
    }
  }

  function detachVideo() {
    clearTimers();
    setBlackout(false);
    if (videoEl) {
      videoEl.removeEventListener('play', syncBlackout);
      videoEl.removeEventListener('pause', syncBlackout);
      videoEl.removeEventListener('seeked', syncBlackout);
      videoEl.removeEventListener('ratechange', syncBlackout);
      videoEl.removeEventListener('loadedmetadata', syncBlackout);
      videoEl.removeEventListener('ended', syncBlackout);
      if (timeUpdateAttached) {
        videoEl.removeEventListener('timeupdate', syncBlackout);
        timeUpdateAttached = false;
      }
      videoEl = null;
    }
  }

  function attachVideo(retriesLeft) {
    const found = findActiveVideo();
    if (!found) {
      if (retriesLeft > 0) {
        attachRetryTimer = setTimeout(() => attachVideo(retriesLeft - 1), 300);
      }
      return;
    }

    if (videoEl === found) {
      updateTimeUpdateListener();
      syncBlackout();
      return;
    }

    detachVideo();
    videoEl = found;

    videoEl.addEventListener('play', syncBlackout, { passive: true });
    videoEl.addEventListener('pause', syncBlackout, { passive: true });
    videoEl.addEventListener('seeked', syncBlackout, { passive: true });
    videoEl.addEventListener('ratechange', syncBlackout, { passive: true });
    videoEl.addEventListener('loadedmetadata', syncBlackout, { passive: true });
    videoEl.addEventListener('ended', syncBlackout, { passive: true });

    updateTimeUpdateListener();
    syncBlackout();
  }

  async function loadCurrentVideoData() {
    const videoId = Core.extractVideoId(location.href);
    currentVideoId = videoId;

    if (!videoId) {
      mergedIntervals = [];
      detachVideo();
      removeOverlay();
      return;
    }

    const key = videoStorageKey(videoId);
    try {
      const data = await ext.storage.local.get([SETTINGS_KEY, key]);
      if (data[SETTINGS_KEY]) {
        settings = {
          enabled: data[SETTINGS_KEY].enabled !== false,
          muteDuringBlackout: Boolean(data[SETTINGS_KEY].muteDuringBlackout)
        };
      }
      const ranges = Array.isArray(data[key]) ? data[key] : [];
      mergedIntervals = Core.mergeIntervals(ranges);
    } catch {
      mergedIntervals = [];
    }

    if (mergedIntervals.length === 0) {
      setBlackout(false);
      removeOverlay();
    }

    attachVideo(10);
  }

  function onStorageChanged(changes, areaName) {
    if (areaName !== 'local') return;

    let relevant = false;
    if (changes[SETTINGS_KEY]) {
      const next = changes[SETTINGS_KEY].newValue || {};
      settings = {
        enabled: next.enabled !== false,
        muteDuringBlackout: Boolean(next.muteDuringBlackout)
      };
      relevant = true;
    }

    if (currentVideoId) {
      const key = videoStorageKey(currentVideoId);
      if (changes[key]) {
        const ranges = Array.isArray(changes[key].newValue) ? changes[key].newValue : [];
        mergedIntervals = Core.mergeIntervals(ranges);
        relevant = true;
      }
    }

    if (relevant) {
      if (!videoEl) {
        attachVideo(5);
      } else {
        if (mergedIntervals.length === 0) {
          setBlackout(false);
          removeOverlay();
        }
        updateTimeUpdateListener();
        syncBlackout();
      }
    }
  }

  function onRuntimeMessage(message, _sender, sendResponse) {
    if (!message || typeof message !== 'object') return false;

    if (message.type === 'GET_VIDEO_STATE') {
      const vid = Core.extractVideoId(location.href);
      if (vid !== currentVideoId) {
        loadCurrentVideoData();
      }
      const v = videoEl || findActiveVideo();
      const titleEl = document.querySelector('h1.ytd-watch-metadata yt-formatted-string, h1.title');
      const title = titleEl ? titleEl.textContent.trim() : document.title.replace(/\s*-\s*YouTube$/, '').trim();

      sendResponse({
        videoId: vid,
        currentTime: v && Number.isFinite(v.currentTime) ? v.currentTime : 0,
        duration: v && Number.isFinite(v.duration) ? v.duration : null,
        title
      });
      return false;
    }

    if (message.type === 'SEEK_TO' && typeof message.time === 'number') {
      const v = videoEl || findActiveVideo();
      if (v && Number.isFinite(message.time) && message.time >= 0) {
        v.currentTime = message.time;
        syncBlackout();
      }
      sendResponse({ ok: true });
      return false;
    }

    return false;
  }

  // YouTube SPA navigation hooks (no heavy MutationObserver)
  window.addEventListener('yt-navigate-finish', loadCurrentVideoData, { passive: true });
  window.addEventListener('popstate', loadCurrentVideoData, { passive: true });
  window.addEventListener('pagehide', detachVideo, { passive: true });

  ext.storage.onChanged.addListener(onStorageChanged);
  ext.runtime.onMessage.addListener(onRuntimeMessage);

  loadCurrentVideoData();
})();
