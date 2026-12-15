(function () {
  'use strict';

  const ext = typeof browser !== 'undefined' ? browser : chrome;
  const Core = globalThis.YTBlackoutCore;
  const SETTINGS_KEY = 'settings';

  const els = {
    globalEnabled: document.getElementById('global-enabled'),
    notYoutube: document.getElementById('not-youtube'),
    videoPanel: document.getElementById('video-panel'),
    videoTitle: document.getElementById('video-title'),
    videoId: document.getElementById('video-id'),
    addForm: document.getElementById('add-form'),
    startInput: document.getElementById('start-input'),
    endInput: document.getElementById('end-input'),
    startNow: document.getElementById('start-now'),
    endNow: document.getElementById('end-now'),
    labelInput: document.getElementById('label-input'),
    formError: document.getElementById('form-error'),
    rangeCount: document.getElementById('range-count'),
    clearAll: document.getElementById('clear-all'),
    rangeList: document.getElementById('range-list'),
    noRanges: document.getElementById('no-ranges'),
    muteToggle: document.getElementById('mute-toggle')
  };

  let activeTabId = null;
  let currentVideoId = null;
  let ranges = [];
  let settings = { enabled: true, muteDuringBlackout: false };

  function storageKey(videoId) {
    return `v:${videoId}`;
  }

  function showError(msg) {
    if (!msg) {
      els.formError.textContent = '';
      els.formError.classList.add('hidden');
    } else {
      els.formError.textContent = msg;
      els.formError.classList.remove('hidden');
    }
  }

  async function saveSettings() {
    await ext.storage.local.set({ [SETTINGS_KEY]: settings });
  }

  async function saveRanges() {
    if (!currentVideoId) return;
    ranges = Core.sortRanges(ranges);
    const key = storageKey(currentVideoId);
    if (ranges.length === 0) {
      await ext.storage.local.remove(key);
    } else {
      await ext.storage.local.set({ [key]: ranges });
    }
    renderRanges();
  }

  async function getLiveVideoState() {
    if (activeTabId === null) return null;
    try {
      return await ext.tabs.sendMessage(activeTabId, { type: 'GET_VIDEO_STATE' });
    } catch {
      return null;
    }
  }

  async function seekTo(time) {
    if (activeTabId === null) return;
    try {
      await ext.tabs.sendMessage(activeTabId, { type: 'SEEK_TO', time });
    } catch {
      // Content script may not be ready; ignore safely
    }
  }

  function renderRanges() {
    els.rangeList.textContent = '';
    const count = ranges.length;
    els.rangeCount.textContent = count === 1 ? '1 range' : `${count} ranges`;
    els.clearAll.classList.toggle('hidden', count === 0);
    els.noRanges.classList.toggle('hidden', count > 0);

    const frag = document.createDocumentFragment();
    for (const item of ranges) {
      const li = document.createElement('li');
      li.className = 'range-item' + (item.enabled === false ? ' disabled' : '');

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = item.enabled !== false;
      cb.title = 'Toggle this range';
      cb.addEventListener('change', () => {
        item.enabled = cb.checked;
        saveRanges();
      });

      const main = document.createElement('div');
      main.className = 'range-main';

      const timeBtn = document.createElement('button');
      timeBtn.type = 'button';
      timeBtn.className = 'range-time';
      timeBtn.title = 'Jump video to start time';
      timeBtn.textContent = `${Core.formatTimestamp(item.start)} – ${Core.formatTimestamp(item.end)}`;
      timeBtn.addEventListener('click', () => seekTo(item.start));
      main.appendChild(timeBtn);

      if (item.label) {
        const lbl = document.createElement('div');
        lbl.className = 'range-label';
        lbl.textContent = item.label;
        lbl.title = item.label;
        main.appendChild(lbl);
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-delete';
      delBtn.title = 'Delete range';
      delBtn.textContent = '×';
      delBtn.addEventListener('click', () => {
        ranges = ranges.filter((r) => r.id !== item.id);
        saveRanges();
      });

      li.appendChild(cb);
      li.appendChild(main);
      li.appendChild(delBtn);
      frag.appendChild(li);
    }

    els.rangeList.appendChild(frag);
  }

  async function fillCurrentTime(inputEl) {
    const state = await getLiveVideoState();
    if (state && typeof state.currentTime === 'number') {
      inputEl.value = Core.formatTimestamp(Math.floor(state.currentTime));
      showError('');
    } else {
      showError('Could not read current time. Try refreshing the YouTube tab.');
    }
  }

  els.startNow.addEventListener('click', () => fillCurrentTime(els.startInput));
  els.endNow.addEventListener('click', () => fillCurrentTime(els.endInput));

  els.globalEnabled.addEventListener('change', () => {
    settings.enabled = els.globalEnabled.checked;
    saveSettings();
  });

  els.muteToggle.addEventListener('change', () => {
    settings.muteDuringBlackout = els.muteToggle.checked;
    saveSettings();
  });

  els.clearAll.addEventListener('click', () => {
    ranges = [];
    saveRanges();
  });

  els.addForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');

    const start = Core.parseTimestamp(els.startInput.value);
    const end = Core.parseTimestamp(els.endInput.value);

    if (start === null) {
      showError('Enter a valid start time (e.g. 1:15 or 75).');
      els.startInput.focus();
      return;
    }
    if (end === null) {
      showError('Enter a valid end time (e.g. 1:30 or 90).');
      els.endInput.focus();
      return;
    }
    if (end <= start) {
      showError('End time must be after start time.');
      els.endInput.focus();
      return;
    }

    const label = els.labelInput.value.trim();
    ranges.push({
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      start,
      end,
      label: label || undefined,
      enabled: true
    });

    els.startInput.value = '';
    els.endInput.value = '';
    els.labelInput.value = '';
    await saveRanges();
    els.startInput.focus();
  });

  async function init() {
    const storedSettings = await ext.storage.local.get(SETTINGS_KEY);
    if (storedSettings[SETTINGS_KEY]) {
      settings = {
        enabled: storedSettings[SETTINGS_KEY].enabled !== false,
        muteDuringBlackout: Boolean(storedSettings[SETTINGS_KEY].muteDuringBlackout)
      };
    }
    els.globalEnabled.checked = settings.enabled;
    els.muteToggle.checked = settings.muteDuringBlackout;

    const tabs = await ext.tabs.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0];
    if (!tab || !tab.url) {
      els.notYoutube.classList.remove('hidden');
      return;
    }

    activeTabId = tab.id;
    let videoId = Core.extractVideoId(tab.url);
    let title = tab.title ? tab.title.replace(/\s*-\s*YouTube$/, '').trim() : '';

    const liveState = await getLiveVideoState();
    if (liveState && liveState.videoId) {
      videoId = liveState.videoId;
      if (liveState.title) title = liveState.title;
    }

    if (!videoId) {
      els.notYoutube.classList.remove('hidden');
      return;
    }

    currentVideoId = videoId;
    els.videoTitle.textContent = title || 'YouTube Video';
    els.videoTitle.title = title || videoId;
    els.videoId.textContent = `Video ID: ${videoId}`;

    const key = storageKey(videoId);
    const data = await ext.storage.local.get(key);
    ranges = Core.sortRanges(Array.isArray(data[key]) ? data[key] : []);

    els.videoPanel.classList.remove('hidden');
    renderRanges();
  }

  init();
})();
