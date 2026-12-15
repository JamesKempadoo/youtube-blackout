(function (root) {
  'use strict';

  const MAX_SECONDS = 86400 * 7; // 7 days sanity cap
  const MAX_LABEL_LENGTH = 60;
  const MAX_TIMER_MS = 2147483647;
  const MIN_TIMER_MS = 10;
  const TIMER_BUFFER_MS = 15;

  /**
   * Parse a timestamp string or number into seconds (up to millisecond precision).
   * Supported formats: "90", "90.5", "1:30", "01:30.25", "1:02:03", "1:02:03.5"
   * Returns a non-negative number of seconds or null if invalid.
   */
  function parseTimestamp(input) {
    if (typeof input === 'number') {
      if (!Number.isFinite(input) || input < 0 || input > MAX_SECONDS) return null;
      return Math.round(input * 1000) / 1000;
    }

    if (typeof input !== 'string') return null;
    const trimmed = input.trim();
    if (!trimmed) return null;

    // Plain numeric seconds (e.g. "90" or "90.5")
    if (/^\d+(\.\d+)?$/.test(trimmed)) {
      const val = Number(trimmed);
      if (!Number.isFinite(val) || val < 0 || val > MAX_SECONDS) return null;
      return Math.round(val * 1000) / 1000;
    }

    // Colon-separated MM:SS(.ms) or HH:MM:SS(.ms)
    const parts = trimmed.split(':');
    if (parts.length !== 2 && parts.length !== 3) return null;

    const secPart = parts[parts.length - 1];
    if (!/^\d{1,2}(\.\d+)?$/.test(secPart)) return null;
    const seconds = Number(secPart);
    if (seconds >= 60) return null;

    const minPart = parts[parts.length - 2];
    if (!/^\d+$/.test(minPart)) return null;
    const minutes = Number(minPart);

    let hours = 0;
    if (parts.length === 3) {
      if (minutes >= 60) return null;
      const hourPart = parts[0];
      if (!/^\d+$/.test(hourPart)) return null;
      hours = Number(hourPart);
    }

    const total = hours * 3600 + minutes * 60 + seconds;
    if (!Number.isFinite(total) || total < 0 || total > MAX_SECONDS) return null;
    return Math.round(total * 1000) / 1000;
  }

  /**
   * Format seconds into "M:SS" or "H:MM:SS" with up to 3 decimal places when needed.
   */
  function formatTimestamp(seconds) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
      return '0:00';
    }

    const totalMs = Math.round(seconds * 1000);
    const whole = Math.floor(totalMs / 1000);
    const ms = totalMs % 1000;

    const hours = Math.floor(whole / 3600);
    const mins = Math.floor((whole % 3600) / 60);
    const secs = whole % 60;

    const fracStr = ms > 0 ? '.' + String(ms).padStart(3, '0').replace(/0+$/, '') : '';
    const secStr = String(secs).padStart(2, '0') + fracStr;

    if (hours > 0) {
      return `${hours}:${String(mins).padStart(2, '0')}:${secStr}`;
    }
    return `${mins}:${secStr}`;
  }

  const RESERVED_IDS = new Set(['__proto__', 'constructor', 'prototype']);

  function isValidVideoId(id) {
    return typeof id === 'string' && !RESERVED_IDS.has(id) && /^[A-Za-z0-9_-]{6,20}$/.test(id);
  }

  function createRangeId() {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  /**
   * Extract a YouTube video ID from a URL string.
   */
  function extractVideoId(urlString) {
    if (typeof urlString !== 'string' || !urlString) return null;
    let url;
    try {
      url = new URL(urlString);
    } catch {
      return null;
    }

    const host = url.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0];
      return isValidVideoId(id) ? id : null;
    }

    if (host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com')) {
      const segments = url.pathname.split('/').filter(Boolean);
      if (segments.length >= 2 && segments[0] === 'embed') {
        return isValidVideoId(segments[1]) ? segments[1] : null;
      }
      return null;
    }

    if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
      if (url.pathname === '/watch') {
        const id = url.searchParams.get('v');
        return isValidVideoId(id) ? id : null;
      }

      const segments = url.pathname.split('/').filter(Boolean);
      if (
        segments.length >= 2 &&
        (segments[0] === 'shorts' || segments[0] === 'embed' || segments[0] === 'live')
      ) {
        return isValidVideoId(segments[1]) ? segments[1] : null;
      }
    }

    return null;
  }

  /**
   * Sanitize an array of raw stored ranges, discarding malformed entries.
   */
  function sanitizeRanges(raw) {
    if (!Array.isArray(raw)) return [];
    const cleaned = [];
    for (let i = 0; i < raw.length; i++) {
      const r = raw[i];
      if (!r || typeof r !== 'object') continue;
      if (typeof r.start !== 'number' || typeof r.end !== 'number') continue;
      if (!Number.isFinite(r.start) || !Number.isFinite(r.end)) continue;
      if (r.start < 0 || r.end <= r.start || r.end > MAX_SECONDS) continue;

      const entry = {
        id: typeof r.id === 'string' && r.id ? r.id : `r-${i}-${r.start}-${r.end}`,
        start: Math.round(r.start * 1000) / 1000,
        end: Math.round(r.end * 1000) / 1000,
        enabled: r.enabled !== false
      };

      if (typeof r.label === 'string') {
        const trimmed = r.label.trim().slice(0, MAX_LABEL_LENGTH);
        if (trimmed) entry.label = trimmed;
      }

      cleaned.push(entry);
    }
    return sortRanges(cleaned);
  }

  /**
   * Sort raw ranges by start time ascending, then end time ascending.
   */
  function sortRanges(ranges) {
    if (!Array.isArray(ranges)) return [];
    return [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  }

  /**
   * Merge enabled ranges into a compact sorted array of [start, end] tuples.
   * Overlapping or adjacent ranges are merged for O(log n) lookup.
   */
  function mergeIntervals(ranges) {
    if (!Array.isArray(ranges) || ranges.length === 0) return [];

    const valid = [];
    for (let i = 0; i < ranges.length; i++) {
      const r = ranges[i];
      if (!r || r.enabled === false) continue;
      if (typeof r.start !== 'number' || typeof r.end !== 'number') continue;
      if (!Number.isFinite(r.start) || !Number.isFinite(r.end)) continue;
      if (r.start < 0 || r.end <= r.start) continue;
      valid.push([r.start, r.end]);
    }

    if (valid.length === 0) return [];
    valid.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

    const merged = [valid[0]];
    for (let i = 1; i < valid.length; i++) {
      const prev = merged[merged.length - 1];
      const curr = valid[i];
      if (curr[0] <= prev[1]) {
        if (curr[1] > prev[1]) prev[1] = curr[1];
      } else {
        merged.push(curr);
      }
    }
    return merged;
  }

  /**
   * Binary-search merged intervals at currentTime.
   * Returns { isBlackout: boolean, nextBoundary: number | null }.
   */
  function evaluateState(mergedIntervals, currentTime) {
    if (!Array.isArray(mergedIntervals) || mergedIntervals.length === 0) {
      return { isBlackout: false, nextBoundary: null };
    }
    if (typeof currentTime !== 'number' || !Number.isFinite(currentTime)) {
      return { isBlackout: false, nextBoundary: null };
    }

    let lo = 0;
    let hi = mergedIntervals.length - 1;
    let idx = -1;

    // Find the last interval whose start <= currentTime
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (mergedIntervals[mid][0] <= currentTime) {
        idx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    if (idx !== -1 && currentTime < mergedIntervals[idx][1]) {
      return {
        isBlackout: true,
        nextBoundary: mergedIntervals[idx][1]
      };
    }

    const nextIdx = idx + 1;
    return {
      isBlackout: false,
      nextBoundary: nextIdx < mergedIntervals.length ? mergedIntervals[nextIdx][0] : null
    };
  }

  /**
   * Compute the setTimeout delay in milliseconds until nextBoundary,
   * adjusted for playbackRate and clamped to valid 32-bit timer bounds.
   */
  function computeNextTimerDelayMs(currentTime, nextBoundary, playbackRate) {
    if (
      typeof currentTime !== 'number' ||
      typeof nextBoundary !== 'number' ||
      !Number.isFinite(currentTime) ||
      !Number.isFinite(nextBoundary)
    ) {
      return null;
    }
    const rate = typeof playbackRate === 'number' && Number.isFinite(playbackRate) && playbackRate > 0
      ? playbackRate
      : 1;
    const deltaMs = ((nextBoundary - currentTime) / rate) * 1000;
    return Math.max(MIN_TIMER_MS, Math.min(Math.ceil(deltaMs) + TIMER_BUFFER_MS, MAX_TIMER_MS));
  }

  /**
   * Parse multi-line text into blackout ranges.
   * Accepts lines like:
   *   "0:15 - 0:30 Flashing lights"
   *   "- 0:15 - 0:30: Flashing lights"
   *   "1:05-1:20"
   *   "2:00 to 2:15 Spoiler"
   *   "10, 25"
   * Returns { ranges: Array<{start, end, label?}>, errors: Array<{line, text, reason}> }.
   */
  function parseBulkRanges(text) {
    if (typeof text !== 'string') return { ranges: [], errors: [] };

    const lines = text.split(/\r?\n/);
    const ranges = [];
    const errors = [];
    const linePattern = /^(?:[-*•]\s+)?(\d[0-9:.]*\d|\d)\s*(?:-|–|—|,|\bto\b)\s*(\d[0-9:.]*\d|\d)(?:\s*[-–—:]\s*|\s+|$)(.*)$/i;

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i].trim();
      if (!raw || raw.startsWith('#')) continue;

      const match = raw.match(linePattern);
      if (!match) {
        errors.push({ line: i + 1, text: raw, reason: 'Invalid format (use "start - end [note]")' });
        continue;
      }

      const start = parseTimestamp(match[1]);
      const end = parseTimestamp(match[2]);
      if (start === null || end === null) {
        errors.push({ line: i + 1, text: raw, reason: 'Invalid timestamp' });
        continue;
      }
      if (end <= start) {
        errors.push({ line: i + 1, text: raw, reason: 'End time must be after start time' });
        continue;
      }

      const entry = { start, end };
      const note = match[3] ? match[3].trim().slice(0, MAX_LABEL_LENGTH) : '';
      if (note) entry.label = note;
      ranges.push(entry);
    }

    return { ranges, errors };
  }

  /**
   * Format ranges as human-readable lines compatible with parseBulkRanges.
   */
  function formatRangesAsText(ranges) {
    if (!Array.isArray(ranges) || ranges.length === 0) return '';
    return sortRanges(ranges)
      .map((r) => {
        const base = `${formatTimestamp(r.start)} - ${formatTimestamp(r.end)}`;
        return r.label ? `${base} ${r.label}` : base;
      })
      .join('\n');
  }

  /**
   * Build clamped, visually coalesced [start, end] marker segments for a timeline
   * of the given duration, capped at maxMarkers to keep DOM/RAM lightweight.
   */
  function buildVisualMarkers(mergedIntervals, duration, maxMarkers) {
    const cap = typeof maxMarkers === 'number' && maxMarkers > 0 ? Math.floor(maxMarkers) : 250;
    if (!Array.isArray(mergedIntervals) || mergedIntervals.length === 0) return [];
    if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0) return [];

    const visual = [];
    const minGapSec = mergedIntervals.length > cap ? duration * 0.0025 : 0;

    for (let i = 0; i < mergedIntervals.length; i++) {
      const start = Math.max(0, Math.min(mergedIntervals[i][0], duration));
      const end = Math.max(start, Math.min(mergedIntervals[i][1], duration));
      if (end <= start) continue;

      if (minGapSec > 0 && visual.length > 0 && start - visual[visual.length - 1][1] <= minGapSec) {
        if (end > visual[visual.length - 1][1]) {
          visual[visual.length - 1][1] = end;
        }
      } else {
        visual.push([start, end]);
        if (visual.length >= cap) break;
      }
    }

    return visual;
  }

  /**
   * Compute total merged blackout duration in seconds.
   */
  function computeTotalDuration(mergedIntervals) {
    if (!Array.isArray(mergedIntervals) || mergedIntervals.length === 0) return 0;
    let total = 0;
    for (let i = 0; i < mergedIntervals.length; i++) {
      const span = mergedIntervals[i][1] - mergedIntervals[i][0];
      if (Number.isFinite(span) && span > 0) total += span;
    }
    return Math.round(total * 1000) / 1000;
  }

  const api = {
    MAX_SECONDS,
    MAX_LABEL_LENGTH,
    MAX_TIMER_MS,
    parseTimestamp,
    formatTimestamp,
    isValidVideoId,
    createRangeId,
    extractVideoId,
    sanitizeRanges,
    sortRanges,
    mergeIntervals,
    evaluateState,
    computeNextTimerDelayMs,
    computeTotalDuration,
    parseBulkRanges,
    formatRangesAsText,
    buildVisualMarkers
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.YTBlackoutCore = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
