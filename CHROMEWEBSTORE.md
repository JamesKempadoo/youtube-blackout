# Chrome Web Store Listing — YouTube Blackout

> Last Updated: 2026-12-15

## Store Listing

**Extension Name** [REQUIRED]
YouTube Blackout

**Short Description** [REQUIRED]
Black out YouTube videos during custom timestamp ranges while keeping player controls and audio usable.

**Detailed Description** [REQUIRED]
YouTube Blackout lets you automatically cover any YouTube video with a solid black screen during timestamp ranges you define—ideal for skipping past flashing lights, strobe effects, spoilers, or distracting scenes without losing your place or controls.

Key Features
Add any number of blackout timestamp ranges per video with optional notes
Keep the video player controls, scrubber, volume, and fullscreen fully usable during blackout
Optional audio mute during blackout ranges
Visual markers on the YouTube progress bar showing every scheduled blackout range
Press Alt+M on YouTube to mark start and end timestamps on the fly, or Alt+B to toggle blackout anytime
Bulk paste timestamps from video descriptions or comments, and copy ranges out with one click
Built-in Saved Videos library with search, automatic cleanup of unused videos, and JSON backup export and import

How to Use It
1. Open any YouTube video and click the YouTube Blackout icon in your toolbar.
2. Enter Start and End times (or click Now to grab the current timestamp) and click Add.
3. Play the video—the frame automatically turns black during your saved ranges and clears afterward.
4. Use Alt+M while watching to mark start and end points without even opening the popup.

Privacy First
YouTube Blackout collects zero personal data, makes zero external network requests, and stores all your timestamps and preferences strictly on your own device.

**Category** [REQUIRED]
Accessibility

**Single Purpose** [REQUIRED]
Covers the YouTube video frame with a black overlay during user-defined timestamp ranges.

**Primary Language** [REQUIRED]
English

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `icons/icon128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 or 640×400 | ⬜ Not created | |
| Screenshot 2 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | |
| Screenshot 3 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | |
| Small Promo Tile [RECOMMENDED] | 440×280 | ⬜ Not created | |
| Marquee Promo Tile | 1400×560 | ⬜ Not created | |

### Screenshot Notes
- **Screenshot 1:** A YouTube video actively blacked out (`#000` over the video frame) with the YouTube controls and progress-bar markers clearly visible, alongside the YouTube Blackout popup showing the active range highlighted.
- **Screenshot 2:** The popup's Bulk Paste / Copy workflow and mute/markers toggles.
- **Screenshot 3:** The Saved Videos manager view showing search, auto-delete retention, and JSON Export/Import.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `storage` | permissions | Stores the user's per-video blackout timestamp ranges, optional notes, and preferences (mute during blackout, timeline markers, auto-cleanup retention) locally in the browser. |
| `activeTab` | permissions | Reads the active YouTube tab's URL and title when the user opens the popup so the extension can load and edit blackout ranges for the currently open video. |
| `*://*.youtube.com/*`, `*://*.youtube-nocookie.com/embed/*` | content_scripts | Injects the blackout overlay and progress-bar markers onto YouTube video players and embedded YouTube players so user-defined timestamp ranges take effect during playback. |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
`https://<your-username>.github.io/<your-repo>/privacy.html` *(served from `docs/privacy.html` via GitHub Pages)*

## Distribution

**Visibility**: Public
**Regions**: All regions

## Developer Info

**Publisher Name** [REQUIRED]
*(Fill in your developer/publisher name)*

**Contact Email** [REQUIRED]
*(Fill in your public support email)*

**Support URL / Email** [RECOMMENDED]
`https://<your-username>.github.io/<your-repo>/support.html` *(served from `docs/support.html` via GitHub Pages)*

**Homepage URL** [RECOMMENDED]
`https://<your-username>.github.io/<your-repo>/` *(served from `docs/index.html` via GitHub Pages)*

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 1.0.0 | 2026-12-15 | Initial release with per-video blackout ranges, progress-bar markers, mute toggle, Alt+B / Alt+M shortcuts, bulk paste/copy, Saved Videos manager, auto-cleanup, and JSON backup/restore. | Draft |

## Review Notes

### Known Issues / Limitations
- None known. Zero background service worker, zero external dependencies, and zero network requests.

### Rejection History
- None.
