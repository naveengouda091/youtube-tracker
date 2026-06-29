const elements = {
  autoTrack: document.getElementById("autoTrack"),
  trackedUrl: document.getElementById("trackedUrl"),
  saveUrl: document.getElementById("saveUrl"),
  clearUrl: document.getElementById("clearUrl"),
  watched: document.getElementById("watched"),
  skipped: document.getElementById("skipped"),
  pauses: document.getElementById("pauses"),
  paused: document.getElementById("paused"),
  historyCount: document.getElementById("historyCount"),
  historyList: document.getElementById("historyList"),
  status: document.getElementById("status")
};

init();

async function init() {
  const { autoTrack = true, trackedUrl = "" } = await chrome.storage.local.get([
    "autoTrack",
    "trackedUrl"
  ]);

  elements.autoTrack.checked = autoTrack;
  elements.trackedUrl.value = trackedUrl;

  elements.autoTrack.addEventListener("change", async () => {
    await chrome.storage.local.set({ autoTrack: elements.autoTrack.checked });
    updateStatus(elements.autoTrack.checked ? "Automatic tracking is on." : "Automatic tracking is off.");
  });

  elements.saveUrl.addEventListener("click", async () => {
    const url = elements.trackedUrl.value.trim();
    if (url && !getYouTubeVideoId(url)) {
      updateStatus("Enter a valid YouTube video link.");
      return;
    }

    await chrome.storage.local.set({ trackedUrl: url });
    updateStatus(url ? "Tracking is limited to this video." : "Tracking any YouTube video.");
    await refreshMetrics();
  });

  elements.clearUrl.addEventListener("click", async () => {
    elements.trackedUrl.value = "";
    await chrome.storage.local.set({ trackedUrl: "" });
    updateStatus("Tracking any YouTube video.");
    await refreshMetrics();
  });

  await refreshMetrics();
  window.setInterval(refreshMetrics, 1000);
}

async function refreshMetrics() {
  const activeTab = await getActiveTab();
  if (!activeTab?.id || !isYouTubeWatchUrl(activeTab.url)) {
    renderMetrics(null);
    updateStatus("Open a YouTube video tab to begin.");
    await refreshHistory();
    return;
  }

  const response = await sendTabMessage(activeTab.id, { type: "YWT_GET_STATUS" });

  if (response?.metrics) {
    renderMetrics(response.metrics);
    updateStatus(response.tracking ? "Tracking this video now." : "This tab is not being tracked.");
    await refreshHistory();
    return;
  }

  const videoId = getYouTubeVideoId(activeTab.url);
  const databaseSession = await getDatabaseSession(videoId);
  const legacyStorage = await chrome.storage.local.get(`session:${videoId}`);
  const saved = databaseSession || legacyStorage[`session:${videoId}`];
  renderMetrics(saved || null);
  updateStatus("Saved metrics for this video.");
  await refreshHistory();
}

function renderMetrics(metrics) {
  elements.watched.textContent = formatDuration(metrics?.watchedSeconds || 0);
  elements.skipped.textContent = formatDuration(metrics?.skippedSeconds || 0);
  elements.pauses.textContent = String(metrics?.pauseCount || 0);
  elements.paused.textContent = formatDuration(metrics?.pausedSeconds || 0);
}

function updateStatus(message) {
  elements.status.textContent = message;
}

async function refreshHistory() {
  const response = await sendRuntimeMessage({ type: "YWT_DB_GET_SESSIONS" });
  const sessions = response?.sessions || [];

  elements.historyCount.textContent = String(sessions.length);
  elements.historyList.replaceChildren();

  if (!sessions.length) {
    const empty = document.createElement("p");
    empty.className = "history-empty";
    empty.textContent = "No watched videos saved yet.";
    elements.historyList.appendChild(empty);
    return;
  }

  for (const session of sessions.slice(0, 20)) {
    elements.historyList.appendChild(createHistoryItem(session));
  }
}

async function getDatabaseSession(videoId) {
  const response = await sendRuntimeMessage({ type: "YWT_DB_GET_SESSION", videoId });
  return response?.session || null;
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

function sendTabMessage(tabId, message) {
  try {
    const result = chrome.tabs.sendMessage(tabId, message);
    if (result?.catch) {
      return result.catch(() => null);
    }
  } catch {
    return Promise.resolve(null);
  }

  return Promise.resolve(null);
}

function createHistoryItem(session) {
  const item = document.createElement("article");
  item.className = "history-item";

  const title = document.createElement("a");
  title.className = "history-title";
  title.href = session.videoUrl || `https://www.youtube.com/watch?v=${session.videoId}`;
  title.target = "_blank";
  title.textContent = session.title || session.videoId;

  const stats = document.createElement("div");
  stats.className = "history-stats";
  stats.append(
    createStat("Watched", formatDuration(session.watchedSeconds || 0)),
    createStat("Skipped", formatDuration(session.skippedSeconds || 0)),
    createStat("Pauses", String(session.pauseCount || 0)),
    createStat("Paused", formatDuration(session.pausedSeconds || 0)),
    createStat("Rewatch", formatDuration(session.rewatchedSeconds || 0))
  );

  item.append(title, stats);
  return item;
}

function createStat(label, value) {
  const stat = document.createElement("span");
  const strong = document.createElement("strong");
  strong.textContent = value;
  stat.append(label, strong);
  return stat;
}

function formatDuration(totalSeconds) {
  const seconds = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;

  if (minutes < 1) {
    return `${remainingSeconds}s`;
  }

  return `${minutes}m ${remainingSeconds}s`;
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

function isYouTubeWatchUrl(url) {
  return Boolean(getYouTubeVideoId(url));
}

function getYouTubeVideoId(url) {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === "youtu.be") {
      return parsed.pathname.slice(1);
    }

    if (parsed.hostname.endsWith("youtube.com")) {
      return parsed.searchParams.get("v") || "";
    }

    return "";
  } catch {
    return "";
  }
}
