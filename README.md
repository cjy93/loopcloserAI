# LoopCloser AI

An **On-Demand Cognitive Companion** (Chrome Extension + React/Express Web App) powered by **Gemini 4** (`gemini-4-hydrogen` and `gemini-4-neon` on Vertex AI).

LoopCloser AI observes your active screen & browsing work on your command and synthesizes an actionable **Cognitive Wrap-Up Agenda**—separating completed deep work (`>120s` reads, finished tasks) from open loops (`<25s` quick skims, half-done drafts, and fast-scrolled WhatsApp messages).

Deployed on Google Cloud Run at https://loopcloser-ai-324539552127.asia-southeast1.run.app/ 

---

## Screenshots

### Landing Page — Track Selection, Voice Commands & Historical Date Clustering
![LoopCloser AI Landing Page](docs/screenshots/landing-page.png)

### End of Day Summary & Gemini Memory Summary
![End of Day Summary](docs/screenshots/eod-summary.png)

### Done Half-Way & Skimmed Too Fast (<25s)
![Done Half-Way](docs/screenshots/half-done.png)

---

## Key Features

### 1. 2-Card Multi-Page Dashboard
- **Clickable `LoopCloser AI` Logo & Favicon**: Click the logo from any sub-page to bounce back to the landing cards.
- **✅ End of Day Summary**:
  - Completed accomplishments (`>120s` full reads & resolved work).
  - Extracted WhatsApp knowledge & task to-dos.
  - **🧠 Gemini Memory & Personal Intelligence (`Memory Summary`)**: Cross-session insights into ongoing projects and focus areas.
- **⏳ Done Half-Way**:
  - Unfinished drafts, emails, and tasks left half-way.
  - **⚡ Skimmed Too Fast (`<25s` dwell)**: Articles or papers clicked away from too quickly, flagged to revisit.
  - **💬 WhatsApp Fast-Scroll Missed Messages**: Messages scrolled past too fast (`>1500 px/sec`).

### 2. Per-Track Selection & Voice Control
- **Daily Track Selector (`☑ Track` / `☐ Select`)**: Choose to track **both** tracks or **just 1** before starting.
- **Start Only on Your Command**: Tracking never auto-starts on boot; it starts **only** when you click **▶ Start Tracking** or say **`"loopcloser start tracking"`**, and stops on your command or laptop shutdown/lock.
- **Built-In Voice Commands (Web Speech API)**:
  - `"loopcloser start tracking"`
  - `"loopcloser stop tracking"`
  - `"loopcloser select all"`
  - `"loopcloser select summary"`
  - `"loopcloser select half done"`

### 3. Historical Date, Cluster & Collection Synthesis
- Filter and re-analyze any **single date**, **date cluster** (`Today`, `Last 3 Days`, `Last 7 Days`), or **custom collection of historical dates** (`POST /api/synthesize` with `{ dates }`).

### 4. Browser Screen Capture + Chrome Extension
- **Web App (`getDisplayMedia`)**: Click **▶ Start Tracking** (or **📸 Snap Screen**) directly in the web app to capture frames from your screen/tabs.
- **Chrome Extension (Manifest V3, `extension/`)**: Tracks active tab URLs, dwell times (`<25s` vs `>120s`), `chrome.history`, and WhatsApp Web scroll velocity (`content_whatsapp.js`).

---

## Gemini & Google Tools Used

- **Gemini 4 Models (via Vertex AI)**
  - **`gemini-4-hydrogen`**: Stage 1 multimodal screenshot & metadata triage (`POST /api/triage`) using `MediaResolution.MEDIA_RESOLUTION_MEDIUM` and strict JSON Schema (`responseMimeType: "application/json"`, `responseJsonSchema`).
  - **`gemini-4-neon`**: Stage 2 cross-session reasoning, agenda synthesis, and **Gemini Memory & Personal Intelligence (`Memory Summary`)** (`POST /api/synthesize`).
  - **`gemini-3.8-flash-tts`**: Gemini Text-to-Speech (`Aoede` voice) used to generate synced narration for the demo video.
- **Unified Google Gen AI SDK (`@google/genai`)**
  - Configured for **Vertex AI** (`vertexai: true`, Application Default Credentials / Cloud Run service account, `GOOGLE_CLOUD_PROJECT=affable-fabric-516802-v2`, `GOOGLE_CLOUD_LOCATION=global`).
- **Google Cloud Platform**
  - **Google Cloud Run** (`asia-southeast1`) — Serverless container hosting (`https://loopcloser-ai-324539552127.asia-southeast1.run.app/`).
  - **Google Cloud Build & Artifact Registry** — Automated Docker build and deployment from `web-app/Dockerfile`.
  - **Vertex AI API (`aiplatform.googleapis.com`)** — Model inference endpoint.
- **Google Chrome & Web Tools**
  - **Chrome Extension Manifest V3 APIs**: `chrome.tabs`, `chrome.history`, `chrome.idle`, `chrome.alarms`, `chrome.storage.local`, and `chrome.offscreen`.
  - **Google Fonts**: `Fredoka`, `Pacifico`, and `Nunito`.
  - **Google Agent Skills (`google/skills`)**: `gemini-api` and `finding-google-skills` for verified Gemini 4 model IDs and SDK patterns.

---

## Architecture & Tech Stack

- **Frontend (`web-app/src/`)**: React 18, TypeScript, Vite, Tailwind CSS (`Fredoka`, `Pacifico`, and `Nunito` typography).
- **Backend (`web-app/server/`)**: Express (`PORT || 8080`) with `@google/genai` SDK:
  - `POST /api/triage` — Stage 1 multimodal snapshot analysis via `gemini-4-hydrogen` (with automatic local metadata fallback on `429/503`).
  - `POST /api/synthesize` — Stage 2 cross-session synthesis + Memory Summary via `gemini-4-neon`.
  - `GET /api/logs/status`, `GET /api/logs/dates`, `GET /api/snapshots`, `GET /api/memory`, `POST /api/tracking/start`, `POST /api/tracking/stop`.
- **Persistence (`web-app/logs/`)**: Local JSON storage (`session_activity.json`, `archive/`, `thumbnails.json`, `memory_summary.json`, `tracking_state.json`).
- **Deployment (`web-app/Dockerfile`)**: Containerized for Google Cloud Run (`justbuildlah` / `affable-fabric-516802-v2`).

---

## Quick Start

### 1. Environment Setup
Configure `.env` at the repository root (already excluded by `.gitignore`):
```env
GEMINI_BACKEND=vertex
GOOGLE_CLOUD_PROJECT=affable-fabric-516802-v2
GOOGLE_CLOUD_LOCATION=global
GOOGLE_GENAI_USE_ENTERPRISE=true
GEMINI_TRIAGE_MODEL=gemini-4-hydrogen
GEMINI_SYNTHESIS_MODEL=gemini-4-neon
```

### 2. Run Locally
```powershell
cd web-app
npm install
npm run dev
```
- **Web App:** `http://localhost:5173/`
- **Backend API:** `http://localhost:8080`

### 3. Load the Chrome Extension (Optional for Multi-Tab URL Tracking)
1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `extension/`.
3. Click the **LoopCloser AI** icon in Chrome to start tracking or trigger wrap-up.

### 4. Deploy to Google Cloud Run
```powershell
gcloud run deploy loopcloser-ai `
  --source ./web-app `
  --project affable-fabric-516802-v2 `
  --region asia-southeast1 `
  --allow-unauthenticated `
  --set-env-vars GOOGLE_CLOUD_PROJECT=affable-fabric-516802-v2,GOOGLE_CLOUD_LOCATION=global,GOOGLE_GENAI_USE_ENTERPRISE=true
```
