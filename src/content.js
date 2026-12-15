(function () {
  'use strict';

  const Core = globalThis.YTBlackoutCore;
  const Storage = globalThis.YTBlackoutStorage;
  const ext = Storage ? Storage.getExtApi() : null;
  if (!Core || !Storage || !ext) return;

  const OVERLAY_ID = 'yt-blackout-overlay';
  const MARKERS_ID = 'yt-blackout-markers';
  const MAX_RENDERED_MARKERS = 250;
  const VIDEO_EVENTS = ['play', 'pause', 'seeking', 'seeked', 'ratechange', 'loadedmetadata', 'durationchange', 'ended'];

  let currentVideoId = null;
  let loadGeneration = 0;
  let intervalsVersion = 0;
  let videoEl = null;
  let overlayEl = null;
  let markersEl = null;
  let lastMarkerSignature = '';
  let mergedIntervals = [];
  let settings = { ...Storage.DEFAULT_SETTINGS };
  let isBlackedOut = false;
  let didWeMute = false;
  let boundaryTimer = null;
  let attachRetryTimer = null;
  let timeUpdateAttached = false;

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

  function isAdPlaying(video) {
    if (!video) return false;
    const player = video.closest('.html5-video-player');
    if (!player) return false;
    return player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');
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

  function removeMarkers() {
    if (markersEl && markersEl.parentElement) {
      markersEl.remove();
    }
    markersEl = null;
    lastMarkerSignature = '';
  }

  function renderTimelineMarkers() {
    if (
      !settings.enabled ||
      !settings.showTimelineMarkers ||
      mergedIntervals.length === 0 ||
      !videoEl ||
      !videoEl.isConnected ||
      isAdPlaying(videoEl)
    ) {
      removeMarkers();
      return;
    }

    const duration = videoEl.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      removeMarkers();
      return;
    }

    const player = videoEl.closest('.html5-video-player');
    const progressList = player ? player.querySelector('.ytp-progress-list') : null;
    if (!progressList) {
      removeMarkers();
      return;
    }

    const sig = `${currentVideoId}|${Math.round(duration * 10)}|${intervalsVersion}`;
    if (markersEl && markersEl.parentElement === progressList && sig === lastMarkerSignature) {
      return;
    }

    if (markersEl && markersEl.parentElement !== progressList) {
      markersEl.remove();
      markersEl = null;
    }

    if (!markersEl) {
      markersEl = progressList.querySelector(`#${MARKERS_ID}`) || document.createElement('div');
      markersEl.id = MARKERS_ID;
      markersEl.setAttribute('aria-hidden', 'true');
      if (!markersEl.parentElement) {
        progressList.appendChild(markersEl);
      }
    }

    const visualIntervals = Core.buildVisualMarkers(mergedIntervals, duration, MAX_RENDERED_MARKERS);

    markersEl.textContent = '';
    const frag = document.createDocumentFragment();
    for (let i = 0; i < visualIntervals.length; i++) {
      const start = visualIntervals[i][0];
      const end = visualIntervals[i][1];

      const bar = document.createElement('div');
      bar.className = 'yt-blackout-marker';
      bar.style.left = `${(start / duration) * 100}%`;
      bar.style.width = `${Math.max(((end - start) / duration) * 100, 0.25)}%`;
      frag.appendChild(bar);
    }

    markersEl.appendChild(frag);
    lastMarkerSignature = sig;
  }

  function applyMuteOnEnter() {
    if (settings.muteDuringBlackout && videoEl && !videoEl.muted) {
      videoEl.muted = true;
      didWeMute = true;
    }
  }

  function restoreMuteIfOwned() {
    if (didWeMute) {
      if (videoEl) videoEl.muted = false;
      didWeMute = false;
    }
  }

  function setBlackout(active) {
    const stateChanged = active !== isBlackedOut;
    isBlackedOut = active;

    if (active) {
      if (stateChanged || !overlayEl || !overlayEl.isConnected) {
        const el = ensureOverlay(videoEl);
        if (el) el.classList.add('yt-blackout-active');
      }
      if (stateChanged) {
        applyMuteOnEnter();
      }
    } else {
      if (overlayEl) overlayEl.classList.remove('yt-blackout-active');
      if (stateChanged || didWeMute) {
        restoreMuteIfOwned();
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

    if (videoEl && !videoEl.isConnected) {
      detachVideo();
      attachVideo(3);
      return;
    }

    if (!settings.enabled || mergedIntervals.length === 0 || !videoEl || isAdPlaying(videoEl)) {
      setBlackout(false);
      removeMarkers();
      return;
    }

    renderTimelineMarkers();
    const now = videoEl.currentTime;
    const { isBlackout, nextBoundary } = Core.evaluateState(mergedIntervals, now);
    setBlackout(isBlackout);

    if (!videoEl.paused && !videoEl.ended && nextBoundary !== null) {
      const delayMs = Core.computeNextTimerDelayMs(now, nextBoundary, videoEl.playbackRate);
      if (delayMs !== null) {
        boundaryTimer = setTimeout(syncBlackout, delayMs);
      }
    }
  }

  function detachVideo() {
    clearTimers();
    setBlackout(false);
    removeMarkers();
    if (videoEl) {
      for (let i = 0; i < VIDEO_EVENTS.length; i++) {
        videoEl.removeEventListener(VIDEO_EVENTS[i], syncBlackout);
      }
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

    for (let i = 0; i < VIDEO_EVENTS.length; i++) {
      videoEl.addEventListener(VIDEO_EVENTS[i], syncBlackout, { passive: true });
    }

    updateTimeUpdateListener();
    syncBlackout();
  }

  async function loadCurrentVideoData() {
    const gen = ++loadGeneration;
    const videoId = Core.extractVideoId(location.href);
    currentVideoId = videoId;

    if (!videoId) {
      mergedIntervals = [];
      detachVideo();
      removeOverlay();
      return;
    }

    try {
      const ctx = await Storage.loadVideoContext(videoId);
      if (gen !== loadGeneration || currentVideoId !== videoId) return;
      settings = ctx.settings;
      mergedIntervals = Core.mergeIntervals(ctx.ranges);
      intervalsVersion++;
    } catch {
      if (gen !== loadGeneration) return;
      mergedIntervals = [];
      intervalsVersion++;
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
    if (changes[Storage.SETTINGS_KEY]) {
      const prevMute = settings.muteDuringBlackout;
      settings = Storage.normalizeSettings(changes[Storage.SETTINGS_KEY].newValue);
      if (isBlackedOut && settings.muteDuringBlackout !== prevMute) {
        if (settings.muteDuringBlackout) {
          applyMuteOnEnter();
        } else {
          restoreMuteIfOwned();
        }
      }
      relevant = true;
    }

    if (currentVideoId) {
      const key = Storage.videoStorageKey(currentVideoId);
      if (changes[key]) {
        const ranges = Core.sanitizeRanges(changes[key].newValue);
        mergedIntervals = Core.mergeIntervals(ranges);
        intervalsVersion++;
        relevant = true;
      }
    }

    if (relevant) {
      if (!videoEl || !videoEl.isConnected) {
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

    const vid = Core.extractVideoId(location.href);
    // Avoid racing with the active video frame from unrelated hidden YouTube iframes
    if (!vid && window !== window.top) {
      return false;
    }

    if (message.type === 'GET_VIDEO_STATE') {
      if (vid !== currentVideoId) {
        loadCurrentVideoData();
      }
      const v = (videoEl && videoEl.isConnected ? videoEl : null) || findActiveVideo();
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
      if (!vid) return false;
      const v = (videoEl && videoEl.isConnected ? videoEl : null) || findActiveVideo();
      if (v && Number.isFinite(message.time) && message.time >= 0) {
        v.currentTime = message.time;
        syncBlackout();
      }
      sendResponse({ ok: true });
      return false;
    }

    return false;
  }

  function isEditableTarget(el) {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  function onKeyDown(e) {
    if (e.repeat || !currentVideoId || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key !== 'b' && e.key !== 'B') return;
    const target = (typeof e.composedPath === 'function' && e.composedPath()[0]) || e.target;
    if (isEditableTarget(target)) return;

    e.preventDefault();
    settings = { ...settings, enabled: !settings.enabled };
    Storage.saveSettings(settings).catch(() => {});
    updateTimeUpdateListener();
    syncBlackout();
  }

  // YouTube SPA navigation hooks (no heavy MutationObserver)
  window.addEventListener('yt-navigate-finish', loadCurrentVideoData, { passive: true });
  window.addEventListener('yt-page-data-updated', () => {
    if (Core.extractVideoId(location.href) !== currentVideoId) {
      loadCurrentVideoData();
    }
  }, { passive: true });
  window.addEventListener('popstate', loadCurrentVideoData, { passive: true });
  window.addEventListener('pagehide', detachVideo, { passive: true });
  window.addEventListener('keydown', onKeyDown);

  ext.storage.onChanged.addListener(onStorageChanged);
  ext.runtime.onMessage.addListener(onRuntimeMessage);

  loadCurrentVideoData();
})();
