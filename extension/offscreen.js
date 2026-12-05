import { redactSensitiveData } from "./privacy_shield.js";

const canvas = document.getElementById("capture-canvas");
const ctx = canvas.getContext("2d");

function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(new Error(`Failed to load captured frame: ${err?.message || "unknown"}`));
    img.src = dataUrl;
  });
}

function rectToBbox(rect) {
  const x0 = rect.left ?? rect.x ?? 0;
  const y0 = rect.top ?? rect.y ?? 0;
  const x1 = rect.right ?? (x0 + (rect.width ?? 0));
  const y1 = rect.bottom ?? (y0 + (rect.height ?? 0));
  return { x0, y0, x1, y1 };
}

async function detectOcrWords(targetCanvas) {
  if (typeof window.TextDetector !== "function") {
    return [];
  }

  try {
    const detector = new window.TextDetector();
    const detected = await detector.detect(targetCanvas);
    const ocrWords = [];

    for (const item of detected) {
      const text = (item.rawValue || "").trim();
      if (!text || !item.boundingBox) continue;

      const bbox = rectToBbox(item.boundingBox);
      ocrWords.push({ text, bbox });

      // Also emit individual tokens so ^CVV$ / ^CVC$ / ^MM/YY$ patterns match within a line
      const tokens = text.split(/\s+/);
      if (tokens.length > 1) {
        for (const token of tokens) {
          if (token) {
            ocrWords.push({ text: token, bbox });
          }
        }
      }
    }

    return ocrWords;
  } catch (err) {
    console.warn("[LoopCloser Offscreen] TextDetector unavailable or failed, using fallback:", err);
    return [];
  }
}

async function processFrame({ dataUrl, activeUrl }) {
  const img = await loadImage(dataUrl);
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);

  const ocrWords = await detectOcrWords(canvas);
  return redactSensitiveData(canvas, ocrWords, activeUrl || "");
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== "offscreen" || message?.type !== "REDACT_FRAME") {
    return false;
  }

  processFrame(message.payload || {})
    .then((result) => sendResponse({ ok: true, result }))
    .catch((err) => {
      console.error("[LoopCloser Offscreen] Redaction error:", err);
      sendResponse({ ok: false, error: err.message || String(err) });
    });

  return true;
});
