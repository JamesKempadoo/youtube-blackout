(function () {
  'use strict';

  const ext = typeof browser !== 'undefined' ? browser : chrome;
  const Core = globalThis.YTBlackoutCore;
  const SETTINGS_KEY = 'settings';

  const elGlobalEnabled = document.getElementById('global-enabled');
  const elMuteToggle = document.getElementById('mute-toggle');
  const elNotYoutube = document.getElementById('not-youtube');
  const elVideoPanel = document.getElementById('video-panel');
  const elVideoTitle = document.getElementById('video-title');
  const elVideoId = document.getElementById('video-id');
  const elForm = document.getElementById('add-form');
  const elStartInput = document.getElementById('start-input');
  const elEndInput = document.getElementById('end-input');
  const elLabelInput = document.getElementById('label-input');
  const elStartNowBtn = document.getElementById('start-now-btn');
  const elEndNowBtn = document.getElementById('end-now-btn');
  const elFormError = document.getElementById('form-error');
  const elRangesCount = document.getElementById('ranges-count');
  const elClearAllBtn = document.getElementById('clear-all-btn');
  const elRangesList = document.getElementById('ranges-list');
  const elRangesEmpty = document.getElementById('ranges-empty');

  let activeTabId = null;
  let currentVideoId = null;
  let ranges = [];
  let settings = { enabled: true, muteDuringBlackout: false };

  function videoStorageKey(videoId) {
    return `v:${videoId}`;
  }

  function showError(msg) {
    if (!msg) {
      elFormError.textContent = '';
      elFormError.classList.add('hidden');
      return;
    }
    elFormError.textContent = msg;
    elFormError.classList.remove('hidden');
  }

  async function saveSettings() {
    await ext.storage.local.set({ [SETTINGS_KEY]: settings });
  }

  async function saveRanges() {
    if (!currentVideoId) return;
    const key = videoStorageKey(currentVideoId);
    if (ranges.length === 0) {
      await ext.storage.local.remove(key);
    } else {
      await ext.storage.local.set({ [key]: Core.sortRanges(ranges) });
    }
  }

  async function getVideoStateFromTab(tabId) {
    try {
      return await ext.tabs.sendMessage(tabId, { type: 'GET_VIDEO_STATE' });
    } catch {
      return null;
    }
  }

  function renderRanges() {
    const sorted = Core.sortRanges(ranges);
    ranges = sorted;

    const count = sorted.length;
    elRangesCount.textContent = count === 1 ? '1 range' : `${count} ranges`;
    elClearAllBtn.classList.toggle('hidden', count === 0);
    elRangesEmpty.classList.toggle('hidden', count > 0);

    elRangesList.textContent = '';
    const fragment = document.createDocumentFragment();

    for (const item of sorted) {
      const li = document.createElement('li');
      li.className = item.enabled === false ? 'range-item disabled' : 'range-item';

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = item.enabled !== false;
      checkbox.title = 'Toggle this range';
      checkbox.addEventListener('change', async () => {
        item.enabled = checkbox.checked;
        await saveRanges();
        renderRanges();
      });

      const info = document.createElement('div');
      info.className = 'range-info';

      const timeBtn = document.createElement('button');
      timeBtn.type = 'button';
      timeBtn.className = 'range-time-btn';
      timeBtn.title = 'Jump video to start time';
      timeBtn.textContent = `${Core.formatTimestamp(item.start)} \u2192 ${Core.formatTimestamp(item.end)}`;
      timeBtn.addEventListener('click', () => {
        if (activeTabId !== null) {
          ext.tabs.sendMessage(activeTabId, { type: 'SEEK_TO', time: item.start }).catch(() => {});
        }
      });
      info.appendChild(timeBtn);

      if (item.label) {
        const lbl = document.createElement('span');
        lbl.className = 'range-label';
        lbl.textContent = item.label;
        lbl.title = item.label;
        info.appendChild(lbl);
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'delete-btn';
      delBtn.title = 'Remove range';
      delBtn.textContent = '\u00d7';
      delBtn.addEventListener('click', async () => {
        ranges = ranges.filter((r) => r.id !== item.id);
        await saveRanges();
        renderRanges();
      });

      li.appendChild(checkbox);
      li.appendChild(info);
      li.appendChild(delBtn);
      fragment.appendChild(li);
    }

    elRangesList.appendChild(fragment);
  }

  async function fillCurrentTime(targetInput) {
    if (activeTabId === null) return;
    const state = await getVideoStateFromTab(activeTabId);
    if (state && typeof state.currentTime === 'number') {
      targetInput.value = Core.formatTimestamp(Math.floor(state.currentTime));
      showError('');
    }
  }

  elStartNowBtn.addEventListener('click', () => fillCurrentTime(elStartInput));
  elEndNowBtn.addEventListener('click', () => fillCurrentTime(elEndInput));

  elGlobalEnabled.addEventListener('change', async () => {
    settings.enabled = elGlobalEnabled.checked;
    await saveSettings();
  });

  elMuteToggle.addEventListener('change', async () => {
    settings.muteDuringBlackout = elMuteToggle.checked;
    await saveSettings();
  });

  elClearAllBtn.addEventListener('click', async () => {
    ranges = [];
    await saveRanges();
    renderRanges();
  });

  elForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');

    const start = Core.parseTimestamp(elStartInput.value);
    const end = Core.parseTimestamp(elEndInput.value);

    if (start === null) {
      showError('Invalid start time. Use seconds, M:SS, or H:MM:SS.');
      elStartInput.focus();
      return;
    }

    if (end === null) {
      showError('Invalid end time. Use seconds, M:SS, or H:MM:SS.');
      elEndInput.focus();
      return;
    }

    if (end <= start) {
      showError('End time must be after start time.');
      elEndInput.focus();
      return;
    }

    const label = elLabelInput.value.trim();
    ranges.push({
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      start,
      end,
      label,
      enabled: true
    });

    await saveRanges();
    renderRanges();

    elStartInput.value = '';
    elEndInput.value = '';
    elLabelInput.value = '';
    elStartInput.focus();
  });

  async function init() {
    const storedSettings = await ext.storage.local.get(SETTINGS_KEY);
    if (storedSettings[SETTINGS_KEY]) {
      settings = {
        enabled: storedSettings[SETTINGS_KEY].enabled !== false,
        muteDuringBlackout: Boolean(storedSettings[SETTINGS_KEY].muteDuringBlackout)
      };
    }
    elGlobalEnabled.checked = settings.enabled;
    elMuteToggle.checked = settings.muteDuringBlackout;

    const tabs = await ext.tabs.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0];
    if (!tab || !tab.url) {
      elNotYoutube.classList.remove('hidden');
      return;
    }

    activeTabId = tab.id;
    let videoId = Core.extractVideoId(tab.url);
    let title = (tab.title || '').replace(/\s*-\s*YouTube$/, '').trim();

    if (videoId) {
      const state = await getVideoStateFromTab(activeTabId);
      if (state) {
        if (state.videoId) videoId = state.videoId;
        if (state.title) title = state.title;
      }
    }

    if (!videoId) {
      elNotYoutube.classList.remove('hidden');
      return;
    }

    currentVideoId = videoId;
    elVideoTitle.textContent = title || 'YouTube Video';
    elVideoTitle.title = title || '';
    elVideoId.textContent = videoId;
    elVideoPanel.classList.remove('hidden');

    const key = videoStorageKey(videoId);
    const stored = await ext.storage.local.get(key);
    ranges = Array.isArray(stored[key]) ? stored[key] : [];
    renderRanges();
  }

  init();
})();
