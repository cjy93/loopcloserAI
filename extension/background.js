const DEFAULT_BACKEND_URL = "http://localhost:8080";
const CAPTURE_INTERVAL_MS = 15000;
const CAPTURE_ALARM_NAME = "loopcloser-capture-alarm";
const OFFSCREEN_PATH = "offscreen.html";

let captureIntervalId = null;
let isCapturing = false;
let lastCaptureMs = 0;
let creatingOffscreenPromise = null;

function normalizeBackendUrl(url) {
  const trimmed = (url || DEFAULT_BACKEND_URL).trim();
  return trimmed.replace(/\/+$/, "") || DEFAULT_BACKEND_URL;
}

function isCapturableUrl(url) {
  return typeof url === "string" && (url.startsWith("http://") || url.startsWith("https://"));
}

function classifyDwell(seconds) {
  if (seconds < 25) return "skimmed_too_fast";
  if (seconds > 120) return "completed";
  return "reading";
}

async function getState() {
  const stored = await chrome.storage.local.get({
    isTracking: false,
    statusSource: "manual_stop",
    activeSince: null,
    snapshotCount: 0,
    backendUrl: DEFAULT_BACKEND_URL,
    lastError: null,
    lastCaptureAt: null,
    lastIdleState: "active",
    activeTabInfo: null,
  });
  return stored;
}

async function setState(patch) {
  await chrome.storage.local.set(patch);
}

async function ensureOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_PATH);
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [offscreenUrl],
  });

  if (existingContexts.length > 0) {
    return;
  }

  if (creatingOffscreenPromise) {
    await creatingOffscreenPromise;
    return;
  }

  creatingOffscreenPromise = chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ["DOM_SCRAPING"],
    justification: "Render captured tab frame onto canvas and run local TextDetector OCR for credit card redaction.",
  });

  try {
    await creatingOffscreenPromise;
  } finally {
    creatingOffscreenPromise = null;
  }
}

async function queryHistoryMetadata(url) {
  if (!isCapturableUrl(url)) {
    return { title: "", visitCount: 0 };
  }

  try {
    const [results, visits] = await Promise.all([
      chrome.history.search({ text: url, maxResults: 5 }),
      chrome.history.getVisits({ url }).catch(() => []),
    ]);

    const exact = results.find((item) => item.url === url) || results[0];
    return {
      title: exact?.title || "",
      visitCount: visits.length || exact?.visitCount || 1,
    };
  } catch (err) {
    console.warn("[LoopCloser] History lookup failed:", err);
    return { title: "", visitCount: 0 };
  }
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tabs[0] || null;
}

async function updateActiveTabDwell(tab) {
  if (!tab || !tab.id) return 0;

  const { activeTabInfo } = await getState();
  const now = Date.now();

  if (activeTabInfo && activeTabInfo.tabId === tab.id && activeTabInfo.url === tab.url) {
    return Math.max(0, Math.round((now - activeTabInfo.enteredAt) / 1000));
  }

  await setState({
    activeTabInfo: {
      tabId: tab.id,
      url: tab.url || "",
      title: tab.title || "",
      enteredAt: now,
    },
  });

  return 0;
}

async function captureAndTriage({ scrollSpeed = "normal", reason = "interval" } = {}) {
  if (isCapturing) return;

  const state = await getState();
  if (!state.isTracking) return;

  const tab = await getActiveTab();
  if (!tab || !isCapturableUrl(tab.url)) {
    return;
  }

  isCapturing = true;
  try {
    const dwellSeconds = await updateActiveTabDwell(tab);
    const dwellStatus = classifyDwell(dwellSeconds);
    const historyMeta = await queryHistoryMetadata(tab.url);

    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: "png",
    });

    await ensureOffscreenDocument();
    const offscreenResponse = await chrome.runtime.sendMessage({
      target: "offscreen",
      type: "REDACT_FRAME",
      payload: {
        dataUrl,
        activeUrl: tab.url,
      },
    });

    if (!offscreenResponse?.ok || !offscreenResponse?.result) {
      throw new Error(offscreenResponse?.error || "Offscreen redaction failed");
    }

    const { safeImageBase64, metadata: privacyMeta } = offscreenResponse.result;
    const metadata = {
      timestamp: new Date().toISOString(),
      active_url: tab.url,
      tab_title: historyMeta.title || tab.title || "",
      history_visit_count: historyMeta.visitCount,
      tab_dwell_seconds: dwellSeconds,
      dwell_status: dwellStatus,
      scroll_speed: scrollSpeed,
      capture_reason: reason,
      card_detected_flag: Boolean(privacyMeta?.card_detected_flag),
      website_domain: privacyMeta?.website_domain ?? null,
    };

    const backendUrl = normalizeBackendUrl(state.backendUrl);
    const response = await fetch(`${backendUrl}/api/triage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ safeImageBase64, metadata }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw new Error(`Triage HTTP ${response.status}: ${errText || response.statusText}`);
    }

    lastCaptureMs = Date.now();
    const latestState = await getState();
    await setState({
      snapshotCount: (latestState.snapshotCount || 0) + 1,
      lastCaptureAt: metadata.timestamp,
      lastError: null,
    });
  } catch (err) {
    console.warn("[LoopCloser] Capture/triage error:", err);
    await setState({
      lastError: err?.message || String(err),
    });
  } finally {
    isCapturing = false;
  }
}

function startCaptureLoop() {
  if (captureIntervalId !== null) {
    clearInterval(captureIntervalId);
  }

  captureIntervalId = setInterval(() => {
    if (Date.now() - lastCaptureMs >= CAPTURE_INTERVAL_MS - 1000) {
      captureAndTriage({ scrollSpeed: "normal", reason: "interval_15s" });
    }
  }, CAPTURE_INTERVAL_MS);

  try {
    chrome.alarms.create(CAPTURE_ALARM_NAME, { periodInMinutes: 0.5 });
  } catch {
    chrome.alarms.create(CAPTURE_ALARM_NAME, { periodInMinutes: 1 });
  }
}

function stopCaptureLoop() {
  if (captureIntervalId !== null) {
    clearInterval(captureIntervalId);
    captureIntervalId = null;
  }
  chrome.alarms.clear(CAPTURE_ALARM_NAME);
}

async function resumeTracking(source) {
  await setState({
    isTracking: true,
    statusSource: source,
    activeSince: new Date().toISOString(),
    lastError: null,
  });
  startCaptureLoop();
}

// Never auto-start on browser startup or install; start ONLY on user command
chrome.runtime.onStartup.addListener(async () => {
  chrome.idle.setDetectionInterval(60);
  stopCaptureLoop();
  await setState({ isTracking: false, statusSource: "manual_stop" });
});

chrome.runtime.onInstalled.addListener(async () => {
  chrome.idle.setDetectionInterval(60);
  stopCaptureLoop();
  await setState({ isTracking: false, statusSource: "manual_stop" });
});

// Only auto-stop on sleep/lock/shutdown; NEVER auto-start on wake
chrome.idle.onStateChanged.addListener(async (newState) => {
  await setState({ lastIdleState: newState });

  if (newState === "locked") {
    stopCaptureLoop();
    await setState({ isTracking: false, statusSource: "shutdown_stop" });
  }
});

chrome.runtime.onSuspend.addListener(() => {
  stopCaptureLoop();
  setState({ isTracking: false, statusSource: "shutdown_stop" }).catch(() => {});
});

// Periodic alarm fallback to keep MV3 service worker capturing
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== CAPTURE_ALARM_NAME) return;
  const state = await getState();
  if (state.isTracking && Date.now() - lastCaptureMs >= CAPTURE_INTERVAL_MS - 1000) {
    await captureAndTriage({ scrollSpeed: "normal", reason: "alarm_tick" });
  }
});

// Track tab switches and dwell times
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    await updateActiveTabDwell(tab);
    const state = await getState();
    if (state.isTracking && isCapturableUrl(tab.url)) {
      await captureAndTriage({ scrollSpeed: "normal", reason: "tab_switch" });
    }
  } catch (err) {
    console.warn("[LoopCloser] onActivated error:", err);
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (!tab.active || changeInfo.status !== "complete") return;
  await updateActiveTabDwell(tab);
  const state = await getState();
  if (state.isTracking && isCapturableUrl(tab.url)) {
    await captureAndTriage({ scrollSpeed: "normal", reason: "tab_loaded" });
  }
});

// Handle messages from popup.js and content_whatsapp.js
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target === "offscreen") return false;

  if (message?.type === "GET_STATUS") {
    getState().then((state) => sendResponse({ ok: true, state }));
    return true;
  }

  if (message?.type === "START_TRACKING") {
    resumeTracking("manual_start").then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.type === "STOP_TRACKING") {
    stopCaptureLoop();
    setState({ isTracking: false, statusSource: "manual_stop" }).then(() =>
      sendResponse({ ok: true }),
    );
    return true;
  }

  if (message?.type === "SET_TRACKING") {
    const enable = Boolean(message.isTracking);
    if (enable) {
      resumeTracking("manual_start").then(() => sendResponse({ ok: true }));
    } else {
      stopCaptureLoop();
      setState({ isTracking: false, statusSource: "manual_stop" }).then(() =>
        sendResponse({ ok: true }),
      );
    }
    return true;
  }

  if (message?.type === "SET_BACKEND_URL") {
    const backendUrl = normalizeBackendUrl(message.backendUrl);
    setState({ backendUrl }).then(() => sendResponse({ ok: true, backendUrl }));
    return true;
  }

  if (message?.type === "CAPTURE_NOW") {
    captureAndTriage({ scrollSpeed: "normal", reason: "manual" }).then(() =>
      sendResponse({ ok: true }),
    );
    return true;
  }

  if (message?.type === "SCROLL_FAST") {
    captureAndTriage({ scrollSpeed: "fast", reason: "whatsapp_fast_scroll" }).then(() =>
      sendResponse({ ok: true }),
    );
    return true;
  }

  return false;
});

// Initialize loop if service worker wakes up while tracking is enabled
getState().then((state) => {
  if (state.isTracking) {
    startCaptureLoop();
  }
});
