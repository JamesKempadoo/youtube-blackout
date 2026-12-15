(function () {
  'use strict';

  const Core = globalThis.YTBlackoutCore;
  const Storage = globalThis.YTBlackoutStorage;
  const ext = Storage ? Storage.getExtApi() : null;
  if (!Core || !Storage || !ext) return;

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
    submitBtn: document.getElementById('submit-btn'),
    cancelEdit: document.getElementById('cancel-edit'),
    formError: document.getElementById('form-error'),
    bulkToggle: document.getElementById('bulk-toggle'),
    bulkPanel: document.getElementById('bulk-panel'),
    bulkInput: document.getElementById('bulk-input'),
    bulkImport: document.getElementById('bulk-import'),
    bulkStatus: document.getElementById('bulk-status'),
    rangeCount: document.getElementById('range-count'),
    copyAll: document.getElementById('copy-all'),
    clearAll: document.getElementById('clear-all'),
    rangeList: document.getElementById('range-list'),
    noRanges: document.getElementById('no-ranges'),
    muteToggle: document.getElementById('mute-toggle'),
    markersToggle: document.getElementById('markers-toggle')
  };

  let activeTabId = null;
  let currentVideoId = null;
  let ranges = [];
  let settings = { ...Storage.DEFAULT_SETTINGS };
  let editingId = null;
  let clearConfirmTimer = null;
  let copyFeedbackTimer = null;

  function makeRangeId() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function resetClearConfirm() {
    if (clearConfirmTimer !== null) {
      clearTimeout(clearConfirmTimer);
      clearConfirmTimer = null;
    }
    els.clearAll.textContent = 'Clear all';
    els.clearAll.classList.remove('confirming');
    els.clearAll.dataset.confirming = '';
  }

  function resetForm() {
    editingId = null;
    els.submitBtn.textContent = 'Add';
    els.cancelEdit.classList.add('hidden');
    els.startInput.value = '';
    els.endInput.value = '';
    els.labelInput.value = '';
    showError('');
  }

  function exitEditMode() {
    resetForm();
    renderRanges();
  }

  function enterEditMode(item) {
    editingId = item.id;
    els.startInput.value = Core.formatTimestamp(item.start);
    els.endInput.value = Core.formatTimestamp(item.end);
    els.labelInput.value = item.label || '';
    els.submitBtn.textContent = 'Save';
    els.cancelEdit.classList.remove('hidden');
    showError('');
    renderRanges();
    els.startInput.focus();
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

  function showBulkStatus(msg, isError) {
    els.bulkStatus.textContent = msg || '';
    els.bulkStatus.classList.toggle('error-text', Boolean(isError));
  }

  async function saveSettings() {
    try {
      await Storage.saveSettings(settings);
    } catch {
      showError('Failed to save settings.');
    }
  }

  async function saveRanges() {
    if (!currentVideoId) return;
    try {
      ranges = await Storage.saveVideoRanges(currentVideoId, ranges);
      renderRanges();
    } catch {
      showError('Failed to save ranges.');
    }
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
    els.copyAll.classList.toggle('hidden', count === 0);
    els.clearAll.classList.toggle('hidden', count === 0);
    els.noRanges.classList.toggle('hidden', count > 0);

    const frag = document.createDocumentFragment();
    for (let i = 0; i < ranges.length; i++) {
      const item = ranges[i];
      const li = document.createElement('li');
      li.className =
        'range-item' +
        (item.enabled === false ? ' disabled' : '') +
        (item.id === editingId ? ' editing' : '');
      li.dataset.id = item.id;

      const rangeLabel = `${Core.formatTimestamp(item.start)} – ${Core.formatTimestamp(item.end)}`;

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = item.enabled !== false;
      cb.title = 'Toggle this range';
      cb.dataset.action = 'toggle';
      cb.setAttribute('aria-label', `Toggle range ${rangeLabel}`);

      const main = document.createElement('div');
      main.className = 'range-main';

      const timeBtn = document.createElement('button');
      timeBtn.type = 'button';
      timeBtn.className = 'range-time';
      timeBtn.title = 'Jump video to start time';
      timeBtn.dataset.action = 'seek';
      timeBtn.textContent = rangeLabel;
      main.appendChild(timeBtn);

      if (item.label) {
        const lbl = document.createElement('div');
        lbl.className = 'range-label';
        lbl.textContent = item.label;
        lbl.title = item.label;
        main.appendChild(lbl);
      }

      const actions = document.createElement('div');
      actions.className = 'range-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn-icon';
      editBtn.title = 'Edit range';
      editBtn.dataset.action = 'edit';
      editBtn.setAttribute('aria-label', `Edit range ${rangeLabel}`);
      editBtn.textContent = '✎';

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-delete';
      delBtn.title = 'Delete range';
      delBtn.dataset.action = 'delete';
      delBtn.setAttribute('aria-label', `Delete range ${rangeLabel}`);
      delBtn.textContent = '×';

      actions.appendChild(editBtn);
      actions.appendChild(delBtn);

      li.appendChild(cb);
      li.appendChild(main);
      li.appendChild(actions);
      frag.appendChild(li);
    }

    els.rangeList.appendChild(frag);
  }

  // Event delegation on rangeList: constant 2 listeners regardless of list size
  els.rangeList.addEventListener('change', (e) => {
    const target = e.target;
    if (!target || target.dataset.action !== 'toggle') return;
    const li = target.closest('.range-item');
    if (!li) return;
    const item = ranges.find((r) => r.id === li.dataset.id);
    if (!item) return;
    item.enabled = target.checked;
    saveRanges();
  });

  els.rangeList.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest('button[data-action]');
    if (!btn) return;
    const li = btn.closest('.range-item');
    if (!li) return;
    const id = li.dataset.id;
    const item = ranges.find((r) => r.id === id);
    if (!item) return;

    const action = btn.dataset.action;
    if (action === 'seek') {
      seekTo(item.start);
    } else if (action === 'edit') {
      enterEditMode(item);
    } else if (action === 'delete') {
      if (editingId === item.id) {
        resetForm();
      }
      ranges = ranges.filter((r) => r.id !== item.id);
      saveRanges();
    }
  });

  async function fillCurrentTime(inputEl) {
    const state = await getLiveVideoState();
    if (state && typeof state.currentTime === 'number') {
      const rounded = Math.round(state.currentTime * 10) / 10;
      inputEl.value = Core.formatTimestamp(rounded);
      showError('');
    } else {
      showError('Could not read current time. Try refreshing the YouTube tab.');
    }
  }

  els.startNow.addEventListener('click', () => fillCurrentTime(els.startInput));
  els.endNow.addEventListener('click', () => fillCurrentTime(els.endInput));
  els.cancelEdit.addEventListener('click', exitEditMode);

  els.globalEnabled.addEventListener('change', () => {
    settings.enabled = els.globalEnabled.checked;
    saveSettings();
  });

  els.muteToggle.addEventListener('change', () => {
    settings.muteDuringBlackout = els.muteToggle.checked;
    saveSettings();
  });

  els.markersToggle.addEventListener('change', () => {
    settings.showTimelineMarkers = els.markersToggle.checked;
    saveSettings();
  });

  els.bulkToggle.addEventListener('click', () => {
    const isHidden = els.bulkPanel.classList.toggle('hidden');
    els.bulkToggle.textContent = isHidden ? 'Bulk paste timestamps' : 'Hide bulk paste';
    showBulkStatus('', false);
    if (!isHidden) els.bulkInput.focus();
  });

  els.bulkImport.addEventListener('click', async () => {
    const raw = els.bulkInput.value;
    if (!raw.trim()) {
      showBulkStatus('Paste at least one range first.', true);
      return;
    }

    const { ranges: parsed, errors } = Core.parseBulkRanges(raw);
    if (parsed.length === 0 && errors.length > 0) {
      showBulkStatus(`Line ${errors[0].line}: ${errors[0].reason}`, true);
      return;
    }

    let added = 0;
    for (const item of parsed) {
      const exists = ranges.some(
        (r) => r.start === item.start && r.end === item.end && (r.label || '') === (item.label || '')
      );
      if (exists) continue;
      ranges.push({
        id: makeRangeId(),
        start: item.start,
        end: item.end,
        label: item.label,
        enabled: true
      });
      added++;
    }

    if (added > 0) {
      await saveRanges();
    }

    if (errors.length > 0) {
      showBulkStatus(`Added ${added}, skipped ${errors.length} invalid line(s).`, true);
    } else {
      els.bulkInput.value = '';
      showBulkStatus(added === 0 ? 'All ranges already exist.' : `Added ${added} range${added === 1 ? '' : 's'}.`, false);
    }
  });

  async function copyTextToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fallback below
      }
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }

  els.copyAll.addEventListener('click', async () => {
    const text = Core.formatRangesAsText(ranges);
    if (!text) return;
    const ok = await copyTextToClipboard(text);
    if (ok) {
      if (copyFeedbackTimer !== null) clearTimeout(copyFeedbackTimer);
      els.copyAll.textContent = 'Copied!';
      copyFeedbackTimer = setTimeout(() => {
        els.copyAll.textContent = 'Copy';
        copyFeedbackTimer = null;
      }, 1500);
    } else {
      showError('Could not copy to clipboard.');
    }
  });

  els.clearAll.addEventListener('click', () => {
    if (els.clearAll.dataset.confirming === '1') {
      resetClearConfirm();
      if (editingId !== null) exitEditMode();
      ranges = [];
      saveRanges();
      return;
    }
    els.clearAll.dataset.confirming = '1';
    els.clearAll.textContent = 'Confirm clear?';
    els.clearAll.classList.add('confirming');
    clearConfirmTimer = setTimeout(resetClearConfirm, 3000);
  });

  els.clearAll.addEventListener('blur', resetClearConfirm);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && editingId !== null) {
      exitEditMode();
    }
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
    const isDuplicate = ranges.some(
      (r) =>
        r.id !== editingId &&
        r.start === start &&
        r.end === end &&
        (r.label || '') === label
    );
    if (isDuplicate) {
      showError('This exact range is already added.');
      return;
    }

    if (editingId !== null) {
      const target = ranges.find((r) => r.id === editingId);
      if (target) {
        target.start = start;
        target.end = end;
        target.label = label || undefined;
      }
    } else {
      ranges.push({
        id: makeRangeId(),
        start,
        end,
        label: label || undefined,
        enabled: true
      });
    }

    resetForm();
    await saveRanges();
    els.startInput.focus();
  });

  async function init() {
    try {
      settings = await Storage.loadSettings();
      els.globalEnabled.checked = settings.enabled;
      els.muteToggle.checked = settings.muteDuringBlackout;
      els.markersToggle.checked = settings.showTimelineMarkers;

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

      const ctx = await Storage.loadVideoContext(videoId);
      ranges = ctx.ranges;

      els.videoPanel.classList.remove('hidden');
      renderRanges();
    } catch {
      els.notYoutube.classList.remove('hidden');
    }
  }

  ext.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes[Storage.SETTINGS_KEY]) {
      settings = Storage.normalizeSettings(changes[Storage.SETTINGS_KEY].newValue);
      els.globalEnabled.checked = settings.enabled;
      els.muteToggle.checked = settings.muteDuringBlackout;
      els.markersToggle.checked = settings.showTimelineMarkers;
    }
    if (currentVideoId) {
      const key = Storage.videoStorageKey(currentVideoId);
      if (changes[key]) {
        ranges = Core.sanitizeRanges(changes[key].newValue);
        if (editingId !== null && !ranges.some((r) => r.id === editingId)) {
          resetForm();
        }
        renderRanges();
      }
    }
  });

  init();
})();
