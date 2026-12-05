// Luhn algorithm to verify real credit card patterns (avoids blocking normal phone numbers)
function isValidCardNumber(digits) {
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = parseInt(digits[i], 10);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

/**
 * Redacts credit card numbers on a canvas BEFORE exporting to JPEG for Gemini 4.
 * @param {HTMLCanvasElement} canvas - Captured screen frame
 * @param {Array<{text: string, bbox: {x0: number, y0: number, x1: number, y1: number}}>} ocrWords - Words from Tesseract.js or Chrome TextDetector
 * @param {string} activeUrl - Current browser tab URL
 */
export function redactSensitiveData(canvas, ocrWords, activeUrl) {
  const ctx = canvas.getContext("2d");
  let cardDetected = false;

  ocrWords.forEach(({ text, bbox }) => {
    const cleanDigits = text.replace(/[\s-]/g, "");
    const isCardPattern = /^\d{13,16}$/.test(cleanDigits) && isValidCardNumber(cleanDigits);
    const isCvvOrExpiry = /^(CVV|CVC|\d{2}\/\d{2,4})$/i.test(text.trim());

    if (isCardPattern || isCvvOrExpiry) {
      cardDetected = true;
      // Draw solid black redaction bar over sensitive pixels
      ctx.fillStyle = "#000000";
      ctx.fillRect(bbox.x0 - 4, bbox.y0 - 4, bbox.x1 - bbox.x0 + 8, bbox.y1 - bbox.y0 + 8);
    }
  });

  const domain = activeUrl ? new URL(activeUrl).hostname : null;

  return {
    safeImageBase64: canvas.toDataURL("image/jpeg", 0.7),
    metadata: {
      card_detected_flag: cardDetected,
      website_domain: cardDetected ? domain : null
    }
  };
}
