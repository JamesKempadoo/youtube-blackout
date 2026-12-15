# YouTube Blackout

A lightweight Chrome and Firefox browser extension that blacks out a YouTube video during user-defined timestamp ranges.

## Features

- **Unlimited timestamp ranges** per YouTube video (supports watch pages, Shorts, Live, and embeds).
- **Flexible timestamp input**: enter `SS`, `M:SS`, `H:MM:SS`, or fractional seconds (`1:23.5`), or click **Now** to capture the current playback time.
- **Minimal RAM & CPU footprint**:
  - **No background service worker** (0 MB background overhead when idle).
  - **Per-video storage keys** (`v:<videoId>`) so only the active video's timestamps are loaded into memory.
  - **Zero polling**: uses merged intervals with $O(\log n)$ binary search and a single precision `setTimeout` scheduled for the exact next blackout boundary (synced to playback rate, play/pause, and seeks).
  - **No DOM MutationObservers**: hooks into YouTube's native `yt-navigate-finish` event.
  - Overlay uses `pointer-events: none` beneath YouTube's controls, so playback controls and scrubbing stay usable.
- **Optional audio mute** during blackout periods.
- **Click any saved range** in the popup to jump directly to its start timestamp.

## Install (Unpacked / Development)

No build step or dependencies required.

### Chrome / Edge / Brave
1. Open `chrome://extensions`.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select this repository folder.

### Firefox
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on...**.
3. Select `manifest.json` inside this repository folder.

## Running Tests

Requires Node.js 18+:

```bash
npm test
```
