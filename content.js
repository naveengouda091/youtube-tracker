const SESSION_SAVE_INTERVAL_MS = 1000;
const SKIP_THRESHOLD_SECONDS = 2.5;
const AUTO_START_GRACE_MS = 500;

let settings = {
  autoTrack: true,
  trackedUrl: ""
};

let currentVideoId = "";
let video = null;
let observer = null;
let saveTimer = null;
let tracking = false;
let lastPlaybackTime = 0;
let lastWallTime = 0;
let pauseStartedAt = 0;
let session = null;

init();

async function init() {
  settings = {
    autoTrack: true,
    trackedUrl: "",
    ...(await chrome.storage.local.get(["autoTrack", "trackedUrl"]))
  };
  chrome.storage.onChanged.addListener(handleStorageChange);
  chrome.runtime.onMessage.addListener(handleMessage);

  waitForVideo();
  hookHistoryNavigation();
}

function handleStorageChange(changes, areaName) {
  if (areaName !== "local") {
    return;
  }

  if (changes.autoTrack) {
    settings.autoTrack = changes.autoTrack.newValue;
  }

  if (changes.trackedUrl) {
    settings.trackedUrl = changes.trackedUrl.newValue;
  }

  evaluateTrackingState();
}

function handleMessage(message, _sender, sendResponse) {
  if (message?.type === "YWT_TAB_ACTIVE") {
    evaluateTrackingState(true);
    sendResponse({ ok: true });
  }

  if (message?.type === "YWT_GET_STATUS") {
    sendResponse({
      tracking,
      videoId: currentVideoId,
      metrics: session ? getDisplayMetrics() : null
    });
  }
}

function waitForVideo() {
  attachToVideo();

  observer = new MutationObserver(() => attachToVideo());
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true
  });
}

function attachToVideo() {
  const found = document.querySelector("video.html5-main-video");
  if (!found || found === video) {
    return;
  }

  if (video) {
    removeVideoListeners(video);
  }

  video = found;
  addVideoListeners(video);
  evaluateTrackingState();
}

function addVideoListeners(target) {
  target.addEventListener("play", handlePlay);
  target.addEventListener("pause", handlePause);
  target.addEventListener("seeking", handleSeeking);
  target.addEventListener("timeupdate", handleTimeUpdate);
  target.addEventListener("ended", handleEnded);
}

function removeVideoListeners(target) {
  target.removeEventListener("play", handlePlay);
  target.removeEventListener("pause", handlePause);
  target.removeEventListener("seeking", handleSeeking);
  target.removeEventListener("timeupdate", handleTimeUpdate);
  target.removeEventListener("ended", handleEnded);
}

function evaluateTrackingState(forceStart = false) {
  const videoId = getCurrentVideoId();
  const shouldTrack =
    Boolean(video) &&
    Boolean(videoId) &&
    isCurrentPageEligible() &&
    (settings.autoTrack || forceStart);

  if (!shouldTrack) {
    stopTracking();
    return;
  }

  if (tracking && currentVideoId === videoId) {
    return;
  }

  startTracking(videoId);
}

async function startTracking(videoId) {
  stopTracking();

  currentVideoId = videoId;
  session = await loadSession(videoId);
  session.videoUrl = location.href;
  session.title = document.title.replace(" - YouTube", "");
  session.lastStartedAt = Date.now();

  tracking = true;
  lastPlaybackTime = video.currentTime || 0;
  lastWallTime = Date.now();
  pauseStartedAt = video.paused ? Date.now() : 0;

  showBadge();
  saveTimer = window.setInterval(saveSession, SESSION_SAVE_INTERVAL_MS);
  window.setTimeout(() => evaluateTrackingState(), AUTO_START_GRACE_MS);
}

function stopTracking() {
  if (!tracking) {
    return;
  }

  finalizePause();
  saveSession();
  tracking = false;
  currentVideoId = "";
  session = null;
  pauseStartedAt = 0;
  hideBadge();

  if (saveTimer) {
    window.clearInterval(saveTimer);
    saveTimer = null;
  }
}

function handlePlay() {
  if (!tracking) {
    evaluateTrackingState();
  }

  finalizePause();
  lastPlaybackTime = video.currentTime || 0;
  lastWallTime = Date.now();
}

function handlePause() {
  if (!tracking || video.ended) {
    return;
  }

  session.pauseCount += 1;
  pauseStartedAt = Date.now();
  saveSession();
}

function handleSeeking() {
  if (!tracking) {
    return;
  }

  const from = lastPlaybackTime || 0;
  const to = video.currentTime || 0;
  const delta = to - from;

  if (Math.abs(delta) >= SKIP_THRESHOLD_SECONDS) {
    if (delta > 0) {
      session.skippedSeconds += delta;
    } else {
      session.rewatchedSeconds += Math.abs(delta);
    }
  }

  lastPlaybackTime = to;
  lastWallTime = Date.now();
  saveSession();
}

function handleTimeUpdate() {
  if (!tracking || video.paused || video.seeking) {
    return;
  }

  const now = Date.now();
  const playbackTime = video.currentTime || 0;
  const playbackDelta = playbackTime - lastPlaybackTime;
  const wallDelta = (now - lastWallTime) / 1000;

  if (playbackDelta > 0 && playbackDelta < SKIP_THRESHOLD_SECONDS) {
    session.watchedSeconds += Math.min(playbackDelta, Math.max(wallDelta + 0.5, playbackDelta));
  }

  lastPlaybackTime = playbackTime;
  lastWallTime = now;
}

function handleEnded() {
  finalizePause();
  saveSession();
}

function finalizePause() {
  if (!tracking || !pauseStartedAt) {
    return;
  }

  session.pausedSeconds += (Date.now() - pauseStartedAt) / 1000;
  pauseStartedAt = 0;
  saveSession();
}

async function loadSession(videoId) {
  const key = getSessionKey(videoId);
  const saved = await chrome.storage.local.get(key);
  const databaseSession = await sendRuntimeMessage({ type: "YWT_DB_GET_SESSION", videoId });

  return {
    videoId,
    videoUrl: location.href,
    title: document.title.replace(" - YouTube", ""),
    watchedSeconds: 0,
    skippedSeconds: 0,
    rewatchedSeconds: 0,
    pauseCount: 0,
    pausedSeconds: 0,
    lastStartedAt: Date.now(),
    updatedAt: Date.now(),
    ...(databaseSession?.session || {}),
    ...(saved[key] || {})
  };
}

function saveSession() {
  if (!session || !currentVideoId) {
    return;
  }

  session.updatedAt = Date.now();
  chrome.storage.local.set({ [getSessionKey(currentVideoId)]: session });
  sendRuntimeMessage({ type: "YWT_DB_SAVE_SESSION", session });
}

function sendRuntimeMessage(message) {
  try {
    const result = chrome.runtime.sendMessage(message);
    if (result?.catch) {
      return result.catch(() => null);
    }
  } catch {
    return Promise.resolve(null);
  }

  return Promise.resolve(null);
}

function getDisplayMetrics() {
  const activePauseSeconds = pauseStartedAt ? (Date.now() - pauseStartedAt) / 1000 : 0;
  return {
    ...session,
    pausedSeconds: session.pausedSeconds + activePauseSeconds
  };
}

function getSessionKey(videoId) {
  return `session:${videoId}`;
}

function getCurrentVideoId() {
  return new URLSearchParams(location.search).get("v") || "";
}

function isCurrentPageEligible() {
  if (document.visibilityState !== "visible") {
    return false;
  }

  if (location.hostname !== "www.youtube.com" || location.pathname !== "/watch") {
    return false;
  }

  if (!settings.trackedUrl) {
    return true;
  }

  return normalizeYouTubeVideoId(settings.trackedUrl) === getCurrentVideoId();
}

function normalizeYouTubeVideoId(url) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === "youtu.be") {
      return parsed.pathname.slice(1);
    }

    return parsed.searchParams.get("v") || "";
  } catch {
    return "";
  }
}

function hookHistoryNavigation() {
  const notify = () => window.setTimeout(evaluateTrackingState, 300);
  const pushState = history.pushState;
  const replaceState = history.replaceState;

  history.pushState = function patchedPushState(...args) {
    const result = pushState.apply(this, args);
    notify();
    return result;
  };

  history.replaceState = function patchedReplaceState(...args) {
    const result = replaceState.apply(this, args);
    notify();
    return result;
  };

  window.addEventListener("popstate", notify);
  window.addEventListener("yt-navigate-finish", notify);
  document.addEventListener("visibilitychange", () => evaluateTrackingState());
}

function showBadge() {
  let badge = document.getElementById("ywt-tracking-badge");
  if (!badge) {
    badge = document.createElement("div");
    badge.id = "ywt-tracking-badge";
    badge.textContent = "Tracking watch time";
    badge.style.cssText = [
      "position:fixed",
      "right:16px",
      "bottom:16px",
      "z-index:2147483647",
      "padding:8px 10px",
      "border-radius:6px",
      "background:#111827",
      "color:#f9fafb",
      "font:12px Arial,sans-serif",
      "box-shadow:0 6px 20px rgba(0,0,0,.28)",
      "pointer-events:none"
    ].join(";");
    document.documentElement.appendChild(badge);
  }
}

function hideBadge() {
  document.getElementById("ywt-tracking-badge")?.remove();
}
