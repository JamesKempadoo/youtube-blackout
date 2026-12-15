(function () {
  'use strict';

  const Core = globalThis.YTBlackoutCore;
  const Storage = globalThis.YTBlackoutStorage;
  const ext = Storage ? Storage.getExtApi() : null;
  if (!Core || !Storage || !ext) return;

  const els = {
    globalEnabled: document.getElementById('global-enabled'),
    libraryToggle: document.getElementById('library-toggle'),
    pausedBanner: document.getElementById('paused-banner'),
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
    toggleAll: document.getElementById('toggle-all'),
    copyAll: document.getElementById('copy-all'),
    clearAll: document.getElementById('clear-all'),
    rangeList: document.getElementById('range-list'),
    noRanges: document.getElementById('no-ranges'),
    muteToggle: document.getElementById('mute-toggle'),
    markersToggle: document.getElementById('markers-toggle'),
    libraryPanel: document.getElementById('library-panel'),
    libraryCount: document.getElementById('library-count'),
    librarySearch: document.getElementById('library-search'),
    libraryList: document.getElementById('library-list'),
    noSavedVideos: document.getElementById('no-saved-videos'),
    exportBackup: document.getElementById('export-backup'),
    importBackup: document.getElementById('import-backup'),
    clearAllVideos: document.getElementById('clear-all-videos'),
    retentionSelect: document.getElementById('retention-select'),
    importFile: document.getElementById('import-file'),
    libraryStatus: document.getElementById('library-status')
  };

  let activeTabId = null;
  let currentWindowId = null;
  let currentVideoId = null;
  let currentVideoTitle = '';
  let currentVideoTime = null;
  let ranges = [];
  let cachedSavedVideos = [];
  let settings = { ...Storage.DEFAULT_SETTINGS };
  let editingId = null;
  let showingLibrary = false;
  let libraryRenderGen = 0;
  let tabLoadGen = 0;
  let copyFeedbackTimer = null;
  let draftSaveTimer = null;

  const MAX_BACKUP_BYTES = 5 * 1024 * 1024;

  function applySettingsToUI() {
    els.globalEnabled.checked = settings.enabled;
    els.muteToggle.checked = settings.muteDuringBlackout;
    els.markersToggle.checked = settings.showTimelineMarkers;
    els.retentionSelect.value = String(settings.retentionDays);
    els.pausedBanner.classList.toggle('hidden', settings.enabled);
    if (currentVideoId) {
      renderRanges();
    }
  }

  function wireTwoStepConfirm(buttonEl, defaultLabel, onConfirm) {
    let timer = null;

    function reset() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      buttonEl.textContent = defaultLabel;
      buttonEl.classList.remove('confirming');
      buttonEl.dataset.confirming = '';
    }

    buttonEl.addEventListener('click', () => {
      if (buttonEl.dataset.confirming === '1') {
        reset();
        onConfirm();
        return;
      }
      buttonEl.dataset.confirming = '1';
      buttonEl.textContent = 'Confirm clear?';
      buttonEl.classList.add('confirming');
      timer = setTimeout(reset, 3000);
    });

    buttonEl.addEventListener('blur', reset);
    return { reset };
  }

  function formatLastUsed(ts) {
    if (typeof ts !== 'number' || !Number.isFinite(ts)) return '';
    const days = Math.floor(Math.max(0, Date.now() - ts) / 86400000);
    if (days === 0) return 'today';
    if (days === 1) return '1d ago';
    return `${days}d ago`;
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

  async function restoreDraftToForm() {
    if (!currentVideoId || editingId !== null) return;
    try {
      const draft = await Storage.loadDraft(currentVideoId);
      if (draft && editingId === null) {
        els.startInput.value = draft.start;
        els.endInput.value = draft.end;
        els.labelInput.value = draft.label;
      }
    } catch {
      // Ignore draft read failure
    }
  }

  function exitEditMode() {
    resetForm();
    renderRanges();
    restoreDraftToForm();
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

  function persistDraftNow() {
    if (draftSaveTimer !== null) {
      clearTimeout(draftSaveTimer);
      draftSaveTimer = null;
    }
    if (!currentVideoId || editingId !== null) return;
    Storage.saveDraft(currentVideoId, {
      start: els.startInput.value,
      end: els.endInput.value,
      label: els.labelInput.value
    }).catch(() => {});
  }

  function scheduleDraftSave() {
    if (!currentVideoId || editingId !== null) return;
    if (draftSaveTimer !== null) clearTimeout(draftSaveTimer);
    draftSaveTimer = setTimeout(persistDraftNow, 150);
  }

  function showLibraryStatus(msg, isError) {
    if (!msg) {
      els.libraryStatus.textContent = '';
      els.libraryStatus.classList.add('hidden');
      els.libraryStatus.classList.remove('error-text');
      return;
    }
    els.libraryStatus.textContent = msg;
    els.libraryStatus.classList.remove('hidden');
    els.libraryStatus.classList.toggle('error-text', Boolean(isError));
  }

  function renderLibraryItems() {
    const query = els.librarySearch.value.trim().toLowerCase();
    const filtered = query
      ? cachedSavedVideos.filter(
          (v) => v.title.toLowerCase().includes(query) || v.videoId.toLowerCase().includes(query)
        )
      : cachedSavedVideos;

    els.libraryList.textContent = '';
    els.libraryCount.textContent = query
      ? `Saved videos (${filtered.length}/${cachedSavedVideos.length})`
      : `Saved videos (${cachedSavedVideos.length})`;
    els.noSavedVideos.textContent =
      cachedSavedVideos.length === 0 ? 'No saved videos yet.' : 'No matching saved videos.';
    els.noSavedVideos.classList.toggle('hidden', filtered.length > 0);
    els.clearAllVideos.classList.toggle('hidden', cachedSavedVideos.length === 0);
    els.librarySearch.classList.toggle('hidden', cachedSavedVideos.length < 4 && !query);
    if (cachedSavedVideos.length === 0) clearLibraryConfirm.reset();

    const frag = document.createDocumentFragment();
    for (let i = 0; i < filtered.length; i++) {
      const item = filtered[i];
      const li = document.createElement('li');
      li.className = 'range-item';
      li.dataset.videoId = item.videoId;

      const main = document.createElement('div');
      main.className = 'range-main';

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'library-title';
      openBtn.dataset.action = 'open-video';
      openBtn.textContent = item.title || `Video ${item.videoId}`;
      openBtn.title = `Open ${item.title || item.videoId} on YouTube`;

      const meta = document.createElement('div');
      meta.className = 'range-label';
      const countText = item.ranges.length === 1 ? '1 range' : `${item.ranges.length} ranges`;
      const age = formatLastUsed(item.lastUsed);
      meta.textContent = age ? `${countText} · ${age} · ${item.videoId}` : `${countText} · ${item.videoId}`;

      main.appendChild(openBtn);
      main.appendChild(meta);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-delete';
      delBtn.dataset.action = 'delete-video';
      delBtn.title = 'Delete all ranges for this video';
      delBtn.setAttribute('aria-label', `Delete saved ranges for ${item.title || item.videoId}`);
      delBtn.textContent = '×';

      li.appendChild(main);
      li.appendChild(delBtn);
      frag.appendChild(li);
    }

    els.libraryList.appendChild(frag);
  }

  async function renderLibrary() {
    const gen = ++libraryRenderGen;
    const videos = await Storage.loadAllSavedVideos();
    if (gen !== libraryRenderGen) return;
    cachedSavedVideos = videos;
    renderLibraryItems();
  }

  function setLibraryView(open) {
    showingLibrary = Boolean(open);
    if (!currentVideoId) {
      els.videoPanel.classList.add('hidden');
      els.notYoutube.classList.remove('hidden');
      els.libraryPanel.classList.remove('hidden');
      els.libraryToggle.classList.add('hidden');
      renderLibrary();
      return;
    }

    els.libraryToggle.classList.remove('hidden');
    els.libraryToggle.classList.toggle('active', showingLibrary);
    els.libraryToggle.textContent = showingLibrary ? 'Back' : 'Saved';
    els.videoPanel.classList.toggle('hidden', showingLibrary);
    els.libraryPanel.classList.toggle('hidden', !showingLibrary);
    if (showingLibrary) {
      showLibraryStatus('', false);
      renderLibrary();
    } else {
      els.librarySearch.value = '';
    }
  }

  async function saveSettings() {
    applySettingsToUI();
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
      if (ranges.length > 0 && currentVideoTitle) {
        Storage.saveVideoTitle(currentVideoId, currentVideoTitle).catch(() => {});
      }
      renderRanges();
    } catch {
      showError('Failed to save ranges.');
    }
  }

  async function getLiveVideoState(preferTopFrame) {
    if (activeTabId === null) return null;
    if (preferTopFrame) {
      try {
        const topState = await ext.tabs.sendMessage(activeTabId, { type: 'GET_VIDEO_STATE' }, { frameId: 0 });
        if (topState && topState.videoId) return topState;
      } catch {
        // Fall through to all-frames query for embeds
      }
    }
    try {
      return await ext.tabs.sendMessage(activeTabId, { type: 'GET_VIDEO_STATE' });
    } catch {
      return null;
    }
  }

  async function seekTo(time) {
    if (activeTabId === null) return;
    try {
      await ext.tabs.sendMessage(activeTabId, { type: 'SEEK_TO', time }, { frameId: 0 });
    } catch {
      try {
        await ext.tabs.sendMessage(activeTabId, { type: 'SEEK_TO', time });
      } catch {
        // Content script may not be ready; ignore safely
      }
    }
  }

  function renderRanges() {
    els.rangeList.textContent = '';
    const count = ranges.length;
    const merged = Core.mergeIntervals(ranges);
    const totalSec = Core.computeTotalDuration(merged);
    const countLabel = count === 1 ? '1 range' : `${count} ranges`;
    els.rangeCount.textContent = totalSec > 0 ? `${countLabel} · ${Core.formatTimestamp(totalSec)}` : countLabel;

    const anyEnabled = ranges.some((r) => r.enabled !== false);
    els.toggleAll.classList.toggle('hidden', count < 2);
    els.toggleAll.textContent = anyEnabled ? 'Disable all' : 'Enable all';
    els.copyAll.classList.toggle('hidden', count === 0);
    els.clearAll.classList.toggle('hidden', count === 0);
    els.noRanges.classList.toggle('hidden', count > 0);

    const frag = document.createDocumentFragment();
    for (let i = 0; i < ranges.length; i++) {
      const item = ranges[i];
      const isEnabled = item.enabled !== false;
      const isActiveNow =
        settings.enabled &&
        isEnabled &&
        typeof currentVideoTime === 'number' &&
        currentVideoTime >= item.start &&
        currentVideoTime < item.end;

      const li = document.createElement('li');
      li.className =
        'range-item' +
        (!isEnabled ? ' disabled' : '') +
        (item.id === editingId ? ' editing' : '') +
        (isActiveNow ? ' active-now' : '');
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
      currentVideoTime = item.start;
      renderRanges();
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
    const state = await getLiveVideoState(true);
    if (state && typeof state.currentTime === 'number') {
      const rounded = Math.round(state.currentTime * 10) / 10;
      inputEl.value = Core.formatTimestamp(rounded);
      showError('');
      persistDraftNow();
    } else {
      showError('Could not read current time. Try refreshing the YouTube tab.');
    }
  }

  els.startInput.addEventListener('input', scheduleDraftSave);
  els.endInput.addEventListener('input', scheduleDraftSave);
  els.labelInput.addEventListener('input', scheduleDraftSave);
  window.addEventListener('pagehide', persistDraftNow);
  els.startNow.addEventListener('click', () => fillCurrentTime(els.startInput));
  els.endNow.addEventListener('click', () => fillCurrentTime(els.endInput));
  els.cancelEdit.addEventListener('click', exitEditMode);
  els.libraryToggle.addEventListener('click', () => setLibraryView(!showingLibrary));
  els.librarySearch.addEventListener('input', renderLibraryItems);

  els.toggleAll.addEventListener('click', () => {
    const anyEnabled = ranges.some((r) => r.enabled !== false);
    const nextEnabled = !anyEnabled;
    for (let i = 0; i < ranges.length; i++) {
      ranges[i].enabled = nextEnabled;
    }
    saveRanges();
  });

  els.libraryList.addEventListener('click', async (e) => {
    const btn = e.target && e.target.closest('button[data-action]');
    if (!btn) return;
    const li = btn.closest('.range-item');
    const vid = li && li.dataset.videoId;
    if (!vid) return;

    if (btn.dataset.action === 'open-video') {
      ext.tabs.create({ url: `https://www.youtube.com/watch?v=${encodeURIComponent(vid)}` });
    } else if (btn.dataset.action === 'delete-video') {
      try {
        await Storage.deleteVideoData(vid);
        if (vid === currentVideoId) {
          ranges = [];
          renderRanges();
        }
        await renderLibrary();
      } catch {
        showLibraryStatus('Failed to delete saved video.', true);
      }
    }
  });

  els.exportBackup.addEventListener('click', async () => {
    try {
      const backup = await Storage.exportBackup();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `youtube-blackout-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showLibraryStatus('Backup exported.', false);
    } catch {
      showLibraryStatus('Failed to export backup.', true);
    }
  });

  els.importBackup.addEventListener('click', () => {
    els.importFile.value = '';
    els.importFile.click();
  });

  const clearLibraryConfirm = wireTwoStepConfirm(els.clearAllVideos, 'Clear all', async () => {
    try {
      const count = await Storage.clearAllVideos();
      ranges = [];
      els.librarySearch.value = '';
      resetForm();
      renderRanges();
      await renderLibrary();
      showLibraryStatus(
        `Cleared timestamps for ${count} video${count === 1 ? '' : 's'}.`,
        false
      );
    } catch {
      showLibraryStatus('Failed to clear saved videos.', true);
    }
  });

  els.retentionSelect.addEventListener('change', async () => {
    settings.retentionDays = Number(els.retentionSelect.value);
    await saveSettings();
    if (settings.retentionDays > 0) {
      try {
        const pruned = await Storage.pruneStaleVideos(settings.retentionDays);
        if (pruned > 0) {
          await renderLibrary();
          if (currentVideoId) {
            const ctx = await Storage.loadVideoContext(currentVideoId);
            ranges = ctx.ranges;
            renderRanges();
          }
          showLibraryStatus(
            `Removed ${pruned} unused video${pruned === 1 ? '' : 's'}.`,
            false
          );
        }
      } catch {
        // Ignore prune error
      }
    }
  });

  els.importFile.addEventListener('change', async () => {
    const file = els.importFile.files && els.importFile.files[0];
    if (!file) return;
    if (file.size > MAX_BACKUP_BYTES) {
      showLibraryStatus('Backup file is too large (max 5 MB).', true);
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const result = await Storage.importBackup(parsed);
      settings = await Storage.loadSettings();
      applySettingsToUI();
      await renderLibrary();
      if (currentVideoId) {
        const ctx = await Storage.loadVideoContext(currentVideoId);
        ranges = ctx.ranges;
        renderRanges();
      }
      showLibraryStatus(
        `Imported ${result.rangeCount} range${result.rangeCount === 1 ? '' : 's'} across ${result.videoCount} video${result.videoCount === 1 ? '' : 's'}.`,
        false
      );
    } catch {
      showLibraryStatus('Invalid backup JSON file.', true);
    }
  });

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
        id: Core.createRangeId(),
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

  const clearRangesConfirm = wireTwoStepConfirm(els.clearAll, 'Clear all', () => {
    if (editingId !== null) exitEditMode();
    ranges = [];
    saveRanges();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (editingId !== null) {
      e.preventDefault();
      exitEditMode();
    } else if (showingLibrary && currentVideoId) {
      e.preventDefault();
      setLibraryView(false);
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

    const wasEditing = editingId !== null;
    if (wasEditing) {
      const target = ranges.find((r) => r.id === editingId);
      if (target) {
        target.start = start;
        target.end = end;
        target.label = label || undefined;
      }
    } else {
      ranges.push({
        id: Core.createRangeId(),
        start,
        end,
        label: label || undefined,
        enabled: true
      });
    }

    resetForm();
    if (!wasEditing) {
      if (draftSaveTimer !== null) {
        clearTimeout(draftSaveTimer);
        draftSaveTimer = null;
      }
      Storage.clearDraft().catch(() => {});
    } else {
      restoreDraftToForm();
    }
    await saveRanges();
    els.startInput.focus();
  });

  async function loadActiveTab(explicitTabId) {
    const gen = ++tabLoadGen;
    persistDraftNow();

    try {
      let tab = null;
      if (typeof explicitTabId === 'number') {
        try {
          tab = await ext.tabs.get(explicitTabId);
        } catch {
          tab = null;
        }
      }
      if (!tab) {
        const tabs = await ext.tabs.query({ active: true, currentWindow: true });
        tab = tabs && tabs[0];
      }
      if (gen !== tabLoadGen) return;

      if (!tab || typeof tab.id !== 'number') {
        activeTabId = null;
        currentVideoId = null;
        currentVideoTitle = '';
        currentVideoTime = null;
        ranges = [];
        resetForm();
        clearRangesConfirm.reset();
        setLibraryView(true);
        return;
      }

      activeTabId = tab.id;
      if (typeof tab.windowId === 'number') {
        currentWindowId = tab.windowId;
      }
      let videoId = tab.url ? Core.extractVideoId(tab.url) : null;
      let title = tab.title ? tab.title.replace(/\s*-\s*YouTube$/, '').trim() : '';

      const liveState = await getLiveVideoState(videoId !== null);
      if (gen !== tabLoadGen) return;

      if (liveState && liveState.videoId) {
        videoId = liveState.videoId;
        if (liveState.title) title = liveState.title;
      }
      currentVideoTime =
        liveState && typeof liveState.currentTime === 'number' && Number.isFinite(liveState.currentTime)
          ? liveState.currentTime
          : null;

      if (!videoId) {
        currentVideoId = null;
        currentVideoTitle = '';
        currentVideoTime = null;
        ranges = [];
        resetForm();
        clearRangesConfirm.reset();
        setLibraryView(true);
        return;
      }

      const switchedVideo = videoId !== currentVideoId;
      currentVideoId = videoId;
      currentVideoTitle = title || '';
      els.videoTitle.textContent = title || 'YouTube Video';
      els.videoTitle.title = title || videoId;
      els.videoId.textContent = `Video ID: ${videoId}`;

      if (switchedVideo) {
        resetForm();
        clearRangesConfirm.reset();
        showBulkStatus('', false);
      }

      const ctx = await Storage.loadVideoContext(videoId);
      if (gen !== tabLoadGen) return;

      ranges = ctx.ranges;
      if (switchedVideo) {
        await restoreDraftToForm();
        if (gen !== tabLoadGen) return;
      }

      if (switchedVideo || els.libraryToggle.classList.contains('hidden')) {
        setLibraryView(false);
      }
      renderRanges();
    } catch {
      if (gen !== tabLoadGen) return;
      currentVideoId = null;
      currentVideoTitle = '';
      ranges = [];
      setLibraryView(true);
    }
  }

  async function init() {
    try {
      settings = await Storage.loadSettings();
      applySettingsToUI();
      if (settings.retentionDays > 0) {
        Storage.pruneStaleVideos(settings.retentionDays).catch(() => {});
      }
    } catch {
      // Keep defaults
    }
    await loadActiveTab();
  }

  if (ext.tabs && ext.tabs.onActivated) {
    ext.tabs.onActivated.addListener((activeInfo) => {
      if (!activeInfo || typeof activeInfo.tabId !== 'number') return;
      if (currentWindowId !== null && activeInfo.windowId !== currentWindowId) return;
      loadActiveTab(activeInfo.tabId);
    });
  }

  if (ext.tabs && ext.tabs.onUpdated) {
    ext.tabs.onUpdated.addListener((tabId, changeInfo) => {
      if (tabId !== activeTabId) return;
      if (changeInfo.url || changeInfo.status === 'complete') {
        loadActiveTab(tabId);
      }
    });
  }

  window.addEventListener('focus', () => {
    loadActiveTab();
  });

  ext.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes[Storage.SETTINGS_KEY]) {
      settings = Storage.normalizeSettings(changes[Storage.SETTINGS_KEY].newValue);
      applySettingsToUI();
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
    if (showingLibrary) {
      const libraryChanged = Object.keys(changes).some(
        (k) => k === Storage.TITLES_KEY || k.startsWith(Storage.VIDEO_KEY_PREFIX)
      );
      if (libraryChanged) {
        renderLibrary();
      }
    }
  });

  init();
})();
