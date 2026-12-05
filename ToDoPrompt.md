PROJECT OVERVIEW & PRODUCT GOAL:
I am building "LoopCloser AI" for the JustBuildLah with Gemini 4 hackathon. It is an On-Demand Cognitive Companion (Chrome Extension + React Web App) that passively observes what a user does on their laptop from the moment the computer boots up or wakes from sleep, and synthesizes an actionable Agenda Notebook whenever the user clicks a "Wrap Up & Analyze" button in Chrome (whether at the end of the day or even days later).

The app solves 5 specific user pain points:
1. Auto-Resume Screen Capture & Multi-Day Analysis: Automatically starts/resumes capturing periodic screenshots of laptop activity as soon as the computer wakes from sleep or restarts, persisting logs locally across sessions until the user manually triggers the synthesis button in Chrome.
2. Half-Done Task Recovery: Flags documents, emails, forms, or tasks the user started halfway and abandoned so they can easily return to them.
3. WhatsApp Fast-Scroll & Knowledge Triage: Detects when the user scrolls through WhatsApp Web too quickly, reminds them of messages they likely missed, and extracts important action items or insights from task-heavy or knowledge-heavy chats into a separate To-Do list.
4. Zero-Knowledge Credit Card Cleanup Reminders: Detects when the user enters credit card details on a website, locally blacks out all card digits in the browser BEFORE anything is saved or sent to Gemini 4 (strictly zero card storage/capture), and adds ONLY the website domain to a reminder list to "remove card details or cancel trial on due time."
5. Browsing History Dwell-Time Filtering: Uses Chrome history and tab dwell time to distinguish articles the user clicked away from too quickly (<25s, flagged to revisit) versus articles read fully (>120s, which are NOT flagged as incomplete and are simply folded into a positive "Completed Work" summary).

---

TECHNICAL IMPLEMENTATION INSTRUCTIONS:
Inspect the existing files in my `loopcloser-ai/` workspace (`extension/manifest.json`, `extension/privacy_shield.js`, `web-app/src/components/AgendaNotebook.tsx`, `web-app/src/lib/prompts.ts`, and `web-app/src/data/mock_eod_data.json`) and build the complete, working end-to-end application:

1. Build the Complete Chrome Extension (`extension/`):
   - Update `extension/manifest.json` to include `"offscreen"` and `"idle"` permissions, plus `"default_popup": "popup.html"` under `"action"`.
   - Create `extension/popup.html` + `extension/popup.js`:
     * Displays current recording status (e.g., "Active since wake/startup • X snapshots logged") and a pause/resume toggle.
     * Features a prominent **"Wrap Up & Analyze Session"** button that triggers `POST /api/synthesize`, opens the React dashboard (`http://localhost:5173` or `http://localhost:3000`), and lets the user start a fresh session cycle afterward.
   - Create `extension/background.js` (Manifest V3 service worker):
     * Listen to `chrome.runtime.onStartup` (computer restart) and `chrome.idle.onStateChanged` (transitioning from `"locked"` or `"idle"` back to `"active"` when waking from sleep) to automatically start/resume tracking without manual intervention.
     * Persist session state and queued events in `chrome.storage.local` so tracking seamlessly survives sleep cycles, restarts, or multi-day work sessions until the user clicks "Wrap Up & Analyze".
     * Track `chrome.tabs` dwell time (`tab_enter_time` and `tab_leave_time`) for every active tab and flag pages closed in <25 seconds as "skimmed_too_fast" vs >120 seconds as "completed".
     * Query `chrome.history` to enrich URL titles and visit counts.
     * Capture periodic screenshots of the active tab every 15 seconds (and immediately on tab switch or WhatsApp fast-scroll events) using `chrome.tabs.captureVisibleTab`.
     * Because Manifest V3 service workers cannot access DOM `<canvas>` directly, create `extension/offscreen.html` + `extension/offscreen.js` that runs `privacy_shield.js` with Chrome's `TextDetector` API (or `Tesseract.js`) to draw black redaction bars over credit card numbers before returning the safe base64 JPEG.
     * POST the redacted base64 image + metadata (`timestamp`, `active_url`, `tab_dwell_seconds`, `scroll_speed`, `card_detected_flag`) to `http://localhost:3000/api/triage`.
   - Create `extension/content_whatsapp.js`:
     * Attach a scroll listener on `https://web.whatsapp.com/*` to measure scroll velocity (`px/sec`). When velocity exceeds 1500px/sec, send a runtime message to `background.js` with `scroll_speed: "fast"` to trigger an immediate capture.

2. Wire Up the Backend & Gemini 4 API Routes (`web-app/`):
   - Set up a Node/Express or Next.js API server running on `http://localhost:3000` with CORS enabled for `chrome-extension://*` and `http://localhost:5173`.
   - Install and use the official `@google/genai` SDK (never deprecated `@google-cloud/vertexai` or `@google/generative-ai`) via `web-app/src/lib/gemini.ts` with `responseMimeType: "application/json"` and strict `responseJsonSchema`:
     * `POST /api/triage`: Receives the redacted base64 screenshot + metadata JSON, calls `triageSnapshot()` using `gemini-4-hydrogen` (with `MediaResolution.MEDIA_RESOLUTION_MEDIUM`, `STAGE_1_TRIAGE_PROMPT`, and `STAGE_1_TRIAGE_JSON_SCHEMA` from `prompts.ts`), and appends the structured result to `web-app/logs/session_activity.json`.
     * `POST /api/synthesize`: Reads all accumulated entries in `web-app/logs/session_activity.json` (whether spanning hours or multiple days), calls `synthesizeSession()` using `gemini-4-neon` (with `STAGE_2_SESSION_SYNTHESIS_PROMPT` and `STAGE_2_SESSION_SYNTHESIS_JSON_SCHEMA` from `prompts.ts`), and returns JSON strictly matching the `EODAgendaData` interface in `AgendaNotebook.tsx`. Include an optional `clearAfter=true` flag to archive/reset the log once wrapped up.

3. Wire Up the Frontend & Live Demo Controls (`web-app/src/App.tsx`):
   - Connect `App.tsx` to render `AgendaNotebook.tsx`.
   - Add a top control bar with:
     * **"Wrap Up & Analyze (Live)"**: Calls `POST /api/synthesize` and displays live processed results.
     * **"Simulate Multi-Day Session (Demo)"**: Loads `mock_eod_data.json` for instant stage presentation fallback.
     * **"Test Card Privacy Shield"**: A live sandbox input where typing `4242 4242 4242 4242` runs `redactSensitiveData()` from `privacy_shield.js` and renders the blacked-out canvas preview on screen.

4. Setup, Verification & Google Cloud Run Submission:
   - Create or update `package.json` with all required dependencies (`@google/genai`, `cors`, `express` or Next.js, Tailwind CSS) and listen on `process.env.PORT || 8080` so the server runs cleanly on Cloud Run.
   - Add a production `Dockerfile` in `web-app/` for Google Cloud Run deployment.
   - Configure Google Cloud Run deployment for:
     * **Project Name**: `justbuildlah`
     * **Project ID**: `affable-fabric-516802-v2`
     * **Project Number**: `324539552127`
     * **Runtime Env Vars**: `GOOGLE_CLOUD_PROJECT=affable-fabric-516802-v2`, `GOOGLE_CLOUD_LOCATION=global`, `GOOGLE_GENAI_USE_ENTERPRISE=true` (uses Cloud Run ADC; ensure the Cloud Run service account has `roles/aiplatform.user` and APIs `aiplatform.googleapis.com` + `run.googleapis.com` are enabled).
   - Provide the exact terminal commands to install dependencies, run locally, deploy to Cloud Run (`gcloud run deploy loopcloser-ai --source ./web-app --project affable-fabric-516802-v2 --region asia-southeast1 --allow-unauthenticated --set-env-vars GOOGLE_CLOUD_PROJECT=affable-fabric-516802-v2,GOOGLE_CLOUD_LOCATION=global,GOOGLE_GENAI_USE_ENTERPRISE=true`), and point the Chrome extension to the deployed Cloud Run URL.
