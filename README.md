# YouTube Watch Tracker Extension

YouTube Watch Tracker is a Chrome extension that measures how a user actually watches YouTube videos. Instead of only checking whether a video was opened, it records useful watch behavior such as how much time was watched, how much was skipped, how often the user paused, and how long the video stayed paused.

## What This Extension Does

This extension tracks YouTube video sessions and stores:

- Watched time
- Skipped forward time
- Rewatched time after seeking backward
- Number of pauses
- Total paused time
- A local database row for every tracked video

It can work in two modes:

- Specific video mode: paste one YouTube link and track only that video.
- Global mode: track every YouTube video watched while the automatic tracking switch is on.

## Why It Is Useful

This is useful when you want more detail than a normal YouTube watch history can provide. For example, it can help with:

- Learning analytics: see whether educational videos are watched fully or skipped.
- Course tracking: understand which lecture videos were actually completed.
- Productivity review: check how much time is spent actively watching videos.
- User behavior analysis: compare watched time, skipped sections, pauses, and paused duration.
- Global tracking: automatically build a local database of watched YouTube videos and their stats.

All tracking data is stored locally in the browser extension. The extension does not send the video history or stats to any external server.

## Load in Chrome

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked**.
4. Select this folder: `youtube-watch-tracker-extension`.

## How it works

- Turn the popup switch on to automatically start tracking whenever the active tab is a YouTube watch page.
- Paste a YouTube video link and click **Save link** to track only that video.
- Click **Track any video** to remove the link filter.
- Open the popup while a YouTube video tab is active to see current or saved metrics.
- In global mode, every YouTube video you watch is added to the **Watched videos** database list in the popup.

Metrics are saved locally in an extension-owned IndexedDB database and mirrored to extension storage for compatibility. A forward seek of at least 2.5 seconds is counted as skipped time. A backward seek is saved as rewatched time for reference.
