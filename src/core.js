(function (root) {
  'use strict';

  const MAX_SECONDS = 86400 * 7; // 7 days sanity cap

  /**
   * Parse a timestamp string or number into seconds.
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
   * Format seconds into "M:SS" or "H:MM:SS" (with optional fractional seconds).
   */
  function formatTimestamp(seconds) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
      return '0:00';
    }

    const rounded = Math.round(seconds * 100) / 100;
    const whole = Math.floor(rounded);
    const frac = Math.round((rounded - whole) * 100);

    const hours = Math.floor(whole / 3600);
    const mins = Math.floor((whole % 3600) / 60);
    const secs = whole % 60;

    const secStr = String(secs).padStart(2, '0') + (frac > 0 ? '.' + String(frac).replace(/0+$/, '') : '');

    if (hours > 0) {
      return `${hours}:${String(mins).padStart(2, '0')}:${secStr}`;
    }
    return `${mins}:${secStr}`;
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

    if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
      if (url.pathname === '/watch') {
        const id = url.searchParams.get('v');
        return isValidVideoId(id) ? id : null;
      }

      const segments = url.pathname.split('/').filter(Boolean);
      if (segments.length >= 2 && (segments[0] === 'shorts' || segments[0] === 'embed' || segments[0] === 'live')) {
        return isValidVideoId(segments[1]) ? segments[1] : null;
      }
    }

    return null;
  }

  function isValidVideoId(id) {
    return typeof id === 'string' && /^[A-Za-z0-9_-]{6,20}$/.test(id);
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

  const api = {
    parseTimestamp,
    formatTimestamp,
    extractVideoId,
    sortRanges,
    mergeIntervals,
    evaluateState
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else {
    root.YTBlackoutCore = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
