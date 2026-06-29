const DEFAULT_SETTINGS = {
  autoTrack: true,
  trackedUrl: ""
};
const DB_NAME = "youtubeWatchTracker";
const DB_VERSION = 1;
const VIDEO_STORE = "videos";
const STORAGE_DB_KEY = "videoDatabase";

chrome.runtime.onInstalled.addListener(async () => {
  const current = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  await chrome.storage.local.set({ ...DEFAULT_SETTINGS, ...current });
  await openDatabase().catch(() => null);
  await migrateLegacySessions();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "YWT_DB_SAVE_SESSION") {
    saveVideoSession(message.session)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message?.type === "YWT_DB_GET_SESSIONS") {
    getVideoSessions()
      .then((sessions) => sendResponse({ ok: true, sessions }))
      .catch((error) => sendResponse({ ok: false, error: error.message, sessions: [] }));
    return true;
  }

  if (message?.type === "YWT_DB_GET_SESSION") {
    getVideoSession(message.videoId)
      .then((session) => sendResponse({ ok: true, session }))
      .catch((error) => sendResponse({ ok: false, error: error.message, session: null }));
    return true;
  }
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab?.url) {
    notifyYouTubeTab(tabId, tab.url);
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" && tab.url) {
    notifyYouTubeTab(tabId, tab.url);
  }
});

async function notifyYouTubeTab(tabId, url) {
  if (!isYouTubeWatchUrl(url)) {
    return;
  }

  const { autoTrack } = await chrome.storage.local.get("autoTrack");
  if (!autoTrack) {
    return;
  }

  sendTabMessage(tabId, { type: "YWT_TAB_ACTIVE" });
}

function isYouTubeWatchUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.hostname === "www.youtube.com" && parsed.pathname === "/watch";
  } catch {
    return false;
  }
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(VIDEO_STORE)) {
        const store = db.createObjectStore(VIDEO_STORE, { keyPath: "videoId" });
        store.createIndex("updatedAt", "updatedAt");
        store.createIndex("lastStartedAt", "lastStartedAt");
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function saveVideoSession(session) {
  if (!session?.videoId) {
    throw new Error("Missing video id.");
  }

  const existing = await getVideoSession(session.videoId).catch(() => null);
  const record = {
    ...existing,
    ...session,
    watchedSeconds: Number(session.watchedSeconds || 0),
    skippedSeconds: Number(session.skippedSeconds || 0),
    rewatchedSeconds: Number(session.rewatchedSeconds || 0),
    pauseCount: Number(session.pauseCount || 0),
    pausedSeconds: Number(session.pausedSeconds || 0),
    firstStartedAt: existing?.firstStartedAt || session.lastStartedAt || Date.now(),
    updatedAt: session.updatedAt || Date.now()
  };

  await saveToStorageDatabase(record);

  try {
    const db = await openDatabase();
    await runStoreRequest(db, VIDEO_STORE, "readwrite", (store) => store.put(record));
  } catch {
    return;
  }
}

async function getVideoSession(videoId) {
  if (!videoId) {
    return null;
  }

  try {
    const db = await openDatabase();
    const session = await runStoreRequest(db, VIDEO_STORE, "readonly", (store) => store.get(videoId));
    if (session) {
      return session;
    }
  } catch {
    // Fall back to extension storage below.
  }

  const database = await getStorageDatabase();
  return database[videoId] || null;
}

async function getVideoSessions() {
  let sessions = [];

  try {
    const db = await openDatabase();
    sessions = await runStoreRequest(db, VIDEO_STORE, "readonly", (store) => store.getAll());
  } catch {
    sessions = [];
  }

  if (!sessions.length) {
    sessions = Object.values(await getStorageDatabase());
  }

  return sessions.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function runStoreRequest(db, storeName, mode, createRequest) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const request = createRequest(transaction.objectStore(storeName));

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => db.close();
    transaction.onerror = () => {
      db.close();
      reject(transaction.error);
    };
  });
}

function sendTabMessage(tabId, message) {
  try {
    const result = chrome.tabs.sendMessage(tabId, message);
    if (result?.catch) {
      result.catch(() => {});
    }
  } catch {
    // The content script may not be ready yet.
  }
}

async function getStorageDatabase() {
  const saved = await chrome.storage.local.get(STORAGE_DB_KEY);
  return saved[STORAGE_DB_KEY] || {};
}

async function saveToStorageDatabase(session) {
  const database = await getStorageDatabase();
  database[session.videoId] = session;
  await chrome.storage.local.set({ [STORAGE_DB_KEY]: database });
}

async function migrateLegacySessions() {
  const allStorage = await chrome.storage.local.get(null);
  const legacySessions = Object.entries(allStorage)
    .filter(([key, value]) => key.startsWith("session:") && value?.videoId)
    .map(([, value]) => value);

  for (const session of legacySessions) {
    await saveVideoSession(session);
  }
}
