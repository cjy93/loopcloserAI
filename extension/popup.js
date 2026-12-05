const DEFAULT_BACKEND_URL = "http://localhost:8080";

const statusDot = document.getElementById("status-dot");
const statusText = document.getElementById("status-text");
const startBtn = document.getElementById("start-btn");
const stopBtn = document.getElementById("stop-btn");
const captureBtn = document.getElementById("capture-btn");
const backendUrlInput = document.getElementById("backend-url");
const saveUrlBtn = document.getElementById("save-url-btn");
const wrapUpBtn = document.getElementById("wrap-up-btn");
const feedbackEl = document.getElementById("feedback");
const presetBtns = document.querySelectorAll(".preset-btn");

let currentState = {
  isTracking: true,
  statusSource: "startup",
  snapshotCount: 0,
  backendUrl: DEFAULT_BACKEND_URL,
  lastError: null,
};

function normalizeUrl(url) {
  return (url || DEFAULT_BACKEND_URL).trim().replace(/\/+$/, "") || DEFAULT_BACKEND_URL;
}

function setFeedback(message, isError = false) {
  feedbackEl.textContent = message || "";
  feedbackEl.classList.toggle("error", Boolean(isError));
}

function renderState(state) {
  currentState = { ...currentState, ...state };
  const count = currentState.snapshotCount ?? 0;
  const sourceMap = {
    wake: "auto-resumed on wake",
    startup: "auto-started on boot",
    manual_start: "started manually",
    sleep_stop: "stopped on sleep/lock",
    manual_stop: "stopped manually",
    paused: "stopped",
  };
  const sourceLabel = sourceMap[currentState.statusSource] || currentState.statusSource || "startup";

  if (currentState.isTracking) {
    statusDot.classList.remove("paused");
    statusText.textContent = `Tracking (${sourceLabel}) • ${count} snapshot${count === 1 ? "" : "s"}`;
    startBtn.disabled = true;
    stopBtn.disabled = false;
    stopBtn.classList.remove("paused-state");
  } else {
    statusDot.classList.add("paused");
    statusText.textContent = `Stopped (${sourceLabel}) • ${count} snapshot${count === 1 ? "" : "s"}`;
    startBtn.disabled = false;
    stopBtn.disabled = true;
    stopBtn.classList.add("paused-state");
  }

  if (document.activeElement !== backendUrlInput) {
    backendUrlInput.value = currentState.backendUrl || DEFAULT_BACKEND_URL;
  }

  if (currentState.lastError) {
    setFeedback(`Last sync note: ${currentState.lastError}`, true);
  }
}

async function refreshStatus() {
  const response = await chrome.runtime.sendMessage({ type: "GET_STATUS" });
  if (response?.ok && response.state) {
    renderState(response.state);
  }
}

startBtn.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "START_TRACKING" });
  const backendUrl = normalizeUrl(backendUrlInput.value);
  fetch(`${backendUrl}/api/tracking/start`, { method: "POST" }).catch(() => {});
  setFeedback("Tracking started (manual backup).");
  await refreshStatus();
});

stopBtn.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "STOP_TRACKING" });
  const backendUrl = normalizeUrl(backendUrlInput.value);
  fetch(`${backendUrl}/api/tracking/stop`, { method: "POST" }).catch(() => {});
  setFeedback("Tracking stopped (manual backup).");
  await refreshStatus();
});

captureBtn.addEventListener("click", async () => {
  captureBtn.disabled = true;
  setFeedback("Capturing & redacting...");
  try {
    await chrome.runtime.sendMessage({ type: "CAPTURE_NOW" });
    await refreshStatus();
    if (!currentState.lastError) {
      setFeedback("Snapshot logged.");
    }
  } finally {
    captureBtn.disabled = false;
  }
});

async function saveBackendUrl(urlValue) {
  const normalized = normalizeUrl(urlValue);
  backendUrlInput.value = normalized;
  await chrome.runtime.sendMessage({ type: "SET_BACKEND_URL", backendUrl: normalized });
  setFeedback(`Saved backend: ${normalized}`);
}

saveUrlBtn.addEventListener("click", () => saveBackendUrl(backendUrlInput.value));

presetBtns.forEach((btn) => {
  btn.addEventListener("click", () => {
    saveBackendUrl(btn.dataset.url);
  });
});

wrapUpBtn.addEventListener("click", async () => {
  const backendUrl = normalizeUrl(backendUrlInput.value);
  await chrome.runtime.sendMessage({ type: "SET_BACKEND_URL", backendUrl });

  wrapUpBtn.disabled = true;
  wrapUpBtn.textContent = "Synthesizing Session...";
  setFeedback("Running Stage 2 Gemini synthesis...");

  try {
    const response = await fetch(`${backendUrl}/api/synthesize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${response.status}`);
    }

    setFeedback("Agenda ready! Opening dashboard...");
    await chrome.tabs.create({ url: backendUrl });
  } catch (err) {
    setFeedback(`Synthesis failed: ${err.message}`, true);
    // Still offer to open dashboard so user can inspect or use Demo mode
    await chrome.tabs.create({ url: backendUrl });
  } finally {
    wrapUpBtn.disabled = false;
    wrapUpBtn.textContent = "Wrap Up & Analyze Session";
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  const patch = {};
  for (const [key, { newValue }] of Object.entries(changes)) {
    patch[key] = newValue;
  }
  renderState(patch);
});

refreshStatus().catch((err) => setFeedback(err.message, true));
