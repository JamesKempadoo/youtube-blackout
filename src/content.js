(function () {
  'use strict';

  const Core = globalThis.YTBlackoutCore;
  const Storage = globalThis.YTBlackoutStorage;
  const ext = Storage ? Storage.getExtApi() : null;
  if (!Core || !Storage || !ext) return;

  const OVERLAY_ID = 'yt-blackout-overlay';
  const MARKERS_ID = 'yt-blackout-markers';
  const TOAST_ID = 'yt-blackout-toast';
  const MAX_RENDERED_MARKERS = 250;
  const VIDEO_EVENTS = ['play', 'playing', 'pause', 'seeking', 'seeked', 'ratechange', 'loadedmetadata', 'durationchange', 'ended'];

  let currentVideoId = null;
  let loadGeneration = 0;
  let intervalsVersion = 0;
  let videoEl = null;
  let overlayEl = null;
  let markersEl = null;
  let toastEl = null;
  let toastTimer = null;
  let quickMarkStart = null;
  let lastMarkerSignature = '';
  let mergedIntervals = [];
  let settings = { ...Storage.DEFAULT_SETTINGS };
  let isBlackedOut = false;
  let didWeMute = false;
  let boundaryTimer = null;
  let attachRetryTimer = null;
  let timeUpdateAttached = false;

  function clearPlaybackTimers() {
    if (boundaryTimer !== null) {
      clearTimeout(boundaryTimer);
      boundaryTimer = null;
    }
    if (attachRetryTimer !== null) {
      clearTimeout(attachRetryTimer);
      attachRetryTimer = null;
    }
  }

  function removeToast() {
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (toastEl && toastEl.parentElement) {
      toastEl.remove();
    }
    toastEl = null;
  }

  function getVideoTitle() {
    const titleEl = document.querySelector('h1.ytd-watch-metadata yt-formatted-string, h1.title');
    return titleEl ? titleEl.textContent.trim() : document.title.replace(/\s*-\s*YouTube$/, '').trim();
  }

  function showToast(message) {
    const v = (videoEl && videoEl.isConnected ? videoEl : null) || findActiveVideo();
    const container = (v && (v.closest('.html5-video-player') || v.parentElement)) || document.body;
    if (!container) return;

    if (toastEl && toastEl.parentElement !== container) {
      toastEl.remove();
      toastEl = null;
    }
    if (!toastEl) {
      toastEl = container.querySelector(`#${TOAST_ID}`) || document.createElement('div');
      toastEl.id = TOAST_ID;
      toastEl.setAttribute('role', 'status');
      toastEl.setAttribute('aria-live', 'polite');
      if (!toastEl.parentElement) {
        container.appendChild(toastEl);
      }
    }

    toastEl.textContent = message;
    toastEl.classList.add('yt-blackout-toast-visible');

    if (typeof document.ariaNotify === 'function') {
      try {
        document.ariaNotify(message);
      } catch {
        // Ignore if unsupported in current context
      }
    }

    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastEl) toastEl.classList.remove('yt-blackout-toast-visible');
      toastTimer = null;
    }, 2400);
  }

  function findActiveVideo() {
    if (location.pathname.startsWith('/shorts/')) {
      const shortsVideo =
        document.querySelector('ytd-reel-video-renderer[is-active] video.html5-main-video') ||
        document.querySelector('ytd-reel-video-renderer[is-active] video');
      if (shortsVideo) return shortsVideo;
    }

    const moviePlayerVideo =
      document.querySelector('#movie_player video.html5-main-video') ||
      document.querySelector('#movie_player video');
    if (moviePlayerVideo) return moviePlayerVideo;

    const candidates = document.querySelectorAll('video.html5-main-video');
    for (let i = 0; i < candidates.length; i++) {
      if (candidates[i].offsetWidth > 0 && candidates[i].offsetHeight > 0) {
        return candidates[i];
      }
    }

    return candidates[0] || document.querySelector('video');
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
    clearPlaybackTimers();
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
    const switchedVideo = videoId !== currentVideoId;
    if (switchedVideo) {
      quickMarkStart = null;
      mergedIntervals = [];
      intervalsVersion++;
      setBlackout(false);
      removeMarkers();
    }
    currentVideoId = videoId;

    if (!videoId) {
      mergedIntervals = [];
      detachVideo();
      removeOverlay();
      removeToast();
      return;
    }

    try {
      const ctx = await Storage.loadVideoContext(videoId);
      if (gen !== loadGeneration || currentVideoId !== videoId) return;
      settings = ctx.settings;
      mergedIntervals = Core.mergeIntervals(ctx.ranges);
      intervalsVersion++;
      if (ctx.ranges.length > 0) {
        Storage.touchVideoLastUsed(videoId).catch(() => { });
      }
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
      const prev = settings;
      settings = Storage.normalizeSettings(changes[Storage.SETTINGS_KEY].newValue);
      const playbackSettingsChanged =
        settings.enabled !== prev.enabled ||
        settings.muteDuringBlackout !== prev.muteDuringBlackout ||
        settings.showTimelineMarkers !== prev.showTimelineMarkers;
      if (isBlackedOut && settings.muteDuringBlackout !== prev.muteDuringBlackout) {
        if (settings.muteDuringBlackout) {
          applyMuteOnEnter();
        } else {
          restoreMuteIfOwned();
        }
      }
      if (playbackSettingsChanged) {
        relevant = true;
      }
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

  function onRuntimeMessage(message, sender, sendResponse) {
    if (!message || typeof message !== 'object') return false;
    if (sender && ext.runtime && ext.runtime.id && sender.id && sender.id !== ext.runtime.id) {
      return false;
    }

    const vid = Core.extractVideoId(location.href);
    // Avoid racing with the active video frame from unrelated hidden YouTube iframes
    if (!vid && window !== window.top) {
      return false;
    }

    if (message.type === 'GET_VIDEO_STATE') {
      if (vid !== currentVideoId) {
        loadCurrentVideoData();
      } else if (vid && (!videoEl || !videoEl.isConnected)) {
        attachVideo(0);
      }
      const v = (videoEl && videoEl.isConnected ? videoEl : null) || findActiveVideo();
      const title = getVideoTitle();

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
      const switchedVideo = vid !== currentVideoId;
      if (switchedVideo) {
        loadCurrentVideoData();
      } else if (!videoEl || !videoEl.isConnected) {
        attachVideo(0);
      }
      const v = (videoEl && videoEl.isConnected ? videoEl : null) || findActiveVideo();
      if (v && Number.isFinite(message.time) && message.time >= 0) {
        v.currentTime = message.time;
        if (!switchedVideo) {
          syncBlackout();
        }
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

  async function handleQuickMark() {
    const vid = currentVideoId || Core.extractVideoId(location.href);
    if (!vid) return;
    const v = (videoEl && videoEl.isConnected ? videoEl : null) || findActiveVideo();
    if (!v || !Number.isFinite(v.currentTime)) return;

    const now = Math.round(v.currentTime * 10) / 10;

    if (quickMarkStart === null || now <= quickMarkStart) {
      quickMarkStart = now;
      const startStr = Core.formatTimestamp(now);
      Storage.saveDraft(vid, { start: startStr, end: '', label: '' }).catch(() => { });
      showToast(`Blackout start: ${startStr} (press Alt+M to set end)`);
      return;
    }

    const start = quickMarkStart;
    const end = now;
    quickMarkStart = null;

    try {
      const ctx = await Storage.loadVideoContext(vid);
      if (Core.extractVideoId(location.href) !== vid) return;

      const isDuplicate = ctx.ranges.some((r) => r.start === start && r.end === end && !r.label);
      if (isDuplicate) {
        showToast(`Range already exists: ${Core.formatTimestamp(start)} – ${Core.formatTimestamp(end)}`);
        return;
      }

      const nextRanges = [
        ...ctx.ranges,
        {
          id: Core.createRangeId(),
          start,
          end,
          enabled: true
        }
      ];
      await Storage.saveVideoRanges(vid, nextRanges);
      Storage.saveVideoTitle(vid, getVideoTitle()).catch(() => { });
      Storage.clearDraft().catch(() => { });
      showToast(`Added blackout: ${Core.formatTimestamp(start)} – ${Core.formatTimestamp(end)}`);
    } catch {
      showToast('Could not save blackout range');
    }
  }

  function onKeyDown(e) {
    if (e.repeat || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const key = e.key.toLowerCase();
    if (key !== 'b' && key !== 'm') return;
    const vid = Core.extractVideoId(location.href);
    if (!vid) return;
    const target = (typeof e.composedPath === 'function' && e.composedPath()[0]) || e.target;
    if (isEditableTarget(target)) return;

    e.preventDefault();
    if (vid !== currentVideoId) {
      loadCurrentVideoData();
    }

    if (key === 'm') {
      handleQuickMark();
      return;
    }

    settings = { ...settings, enabled: !settings.enabled };
    Storage.saveSettings(settings).catch(() => { });
    updateTimeUpdateListener();
    syncBlackout();
    showToast(settings.enabled ? 'YouTube Blackout: On' : 'YouTube Blackout: Off');
  }

  function onDocumentMediaEvent(e) {
    const target = e.target;
    if (!target || target.tagName !== 'VIDEO') return;
    const vid = Core.extractVideoId(location.href);
    if (!vid) return;

    if (vid !== currentVideoId) {
      loadCurrentVideoData();
      return;
    }

    const active = findActiveVideo();
    if (active && active !== videoEl) {
      attachVideo(0);
    } else if (videoEl) {
      syncBlackout();
    }
  }

  // YouTube SPA navigation hooks (no heavy MutationObserver)
  window.addEventListener('yt-navigate-finish', loadCurrentVideoData, { passive: true });
  window.addEventListener('yt-page-data-updated', () => {
    if (Core.extractVideoId(location.href) !== currentVideoId) {
      loadCurrentVideoData();
    }
  }, { passive: true });
  window.addEventListener('popstate', loadCurrentVideoData, { passive: true });
  window.addEventListener('pagehide', () => {
    detachVideo();
    removeToast();
  }, { passive: true });
  window.addEventListener('keydown', onKeyDown);
  document.addEventListener('play', onDocumentMediaEvent, true);
  document.addEventListener('loadedmetadata', onDocumentMediaEvent, true);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    const vid = Core.extractVideoId(location.href);
    if (vid !== currentVideoId) {
      loadCurrentVideoData();
    } else if (videoEl) {
      syncBlackout();
    }
  }, { passive: true });

  ext.storage.onChanged.addListener(onStorageChanged);
  ext.runtime.onMessage.addListener(onRuntimeMessage);

  loadCurrentVideoData();
})();
