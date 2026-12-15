# YouTube Blackout

A lightweight Chrome and Firefox (Manifest V3) extension that blacks out a YouTube video during any number of user-defined timestamp ranges.

## Features

- **Unlimited timestamp ranges per video** — supports `SS`, `MM:SS`, `HH:MM:SS`, and decimal seconds (e.g. `1:23.5`).
- **Inline editing & Bulk Paste / Copy** — edit existing ranges in place, paste dozens of timestamp ranges at once (`0:15 - 0:30 Flashing lights`), or copy your list as plain text to share or back up.
- **Progress bar markers** — optionally highlights blackout periods directly on YouTube's timeline scrubber.
- **Quick keyboard toggle** — press `Alt+B` on YouTube to toggle blackout on/off without opening the popup.
- **One-click "Now" buttons** — grab the video's current playback timestamp directly into Start or End.
- **Click to seek** — click any saved range in the popup to jump straight to its start time.
- **Non-intrusive overlay** — covers only the video frame (`pointer-events: none`) so YouTube's controls, scrubber, and keyboard shortcuts keep working.
- **Optional mute** — optionally mute audio during blackout periods without overriding your own mute state.
- **Built for low RAM & CPU usage**:
  - **No background service worker** — 0 MB memory when you're not on YouTube.
  - **Per-video storage keys** (`v:<videoId>`) — each tab only loads ranges for the active video.
  - **Event-driven scheduling** — merges overlapping ranges and uses $O(\log n)$ binary search + a single precision `setTimeout` synced to `play`/`pause`/`seeked`/`ratechange` instead of `requestAnimationFrame` or polling loops.
  - **No `MutationObserver`** — hooks into YouTube's native `yt-navigate-finish` event for SPA navigation.

## Installation (Unpacked / Developer Mode)

No build step is required.

### Chrome / Edge / Brave
1. Open `chrome://extensions/`.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select this repository folder.

### Firefox (109+)
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on...**.
3. Select `manifest.json` from this repository folder.

## Running Tests

Requires Node.js 18+ (uses the built-in test runner, zero dependencies):

```bash
npm test
```

## Project Structure

- `manifest.json` — Cross-browser Manifest V3 definition (Chrome & Firefox, including embedded videos).
- `src/core.js` — Pure timestamp parsing, formatting, range sanitization, interval merging, binary search, timer math, and URL parsing.
- `src/storage.js` — Shared Chrome/Firefox storage adapter and per-video key management.
- `src/content.js` & `src/content.css` — Lightweight YouTube overlay, ad-aware playback hook, and event-driven scheduler.
- `popup/` — Dark-mode popup UI for managing blackout ranges.
- `tests/` — Unit tests for the core engine and storage adapter.
