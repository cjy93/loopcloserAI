# LoopCloser AI

An **On-Demand Cognitive Companion** (Chrome Extension + React Web App) built for the **JustBuildLah with Gemini 4** hackathon.

LoopCloser AI passively observes laptop activity from the moment the computer boots up or wakes from sleep, and synthesizes an actionable **Agenda Notebook** whenever you click **Wrap Up & Analyze** in Chrome—whether at the end of the day or days later.

## Core Features

1. **Auto-Resume Screen Capture & Multi-Day Analysis**
   - Automatically starts/resumes periodic activity tracking on system startup or wake from sleep.
   - Persists session logs locally across sleep cycles and restarts until you trigger synthesis.

2. **Half-Done Task Recovery**
   - Flags documents, emails, forms, or tasks started halfway and left unfinished, while cross-referencing later activity so resolved items move to **Completed Work**.

3. **WhatsApp Fast-Scroll & Knowledge Triage**
   - Detects fast scrolling on WhatsApp Web, surfaces messages you likely missed, and extracts actionable to-dos or key knowledge points into a separate list.

4. **Zero-Knowledge Credit Card Cleanup Reminders**
   - Uses Luhn validation (`extension/privacy_shield.js`) to detect credit card numbers and CVV/expiry fields locally in the browser and blacks them out on `<canvas>` **before** anything is saved or sent to Gemini 4.
   - Stores **only** the website domain to remind you to remove card details or cancel trials on time.

5. **Browsing History Dwell-Time Filtering**
   - Uses tab dwell time to separate quick skims (`<25s`, flagged to revisit) from full reads (`>120s`, summarized under **Completed Work**).

## Tech Stack & Architecture

- **Chrome Extension (Manifest V3)**: `extension/`
  - `manifest.json` — Extension configuration and permissions.
  - `privacy_shield.js` — Local Luhn-verified credit card & CVV/expiry redaction on `<canvas>`.
- **Web App & Gemini 4 Integration**: `web-app/`
  - `src/components/AgendaNotebook.tsx` — 5-section Cognitive Agenda Notebook UI (`EODAgendaData`).
  - `src/lib/prompts.ts` — Stage 1 triage & Stage 2 cross-session synthesis prompts + strict JSON Schemas.
  - `src/lib/gemini.ts` — Unified `@google/genai` SDK client using `gemini-4-hydrogen` (Stage 1 multimodal triage) and `gemini-4-neon` (Stage 2 synthesis).
  - `src/data/mock_eod_data.json` — Sample multi-day session payload for demo/testing.

## Environment Configuration

Create a `.env` file (never commit it) with either:

- **Google Cloud Run / Gemini Platform (ADC)**
  ```env
  GOOGLE_CLOUD_PROJECT=your-project-id
  GOOGLE_CLOUD_LOCATION=global
  GOOGLE_GENAI_USE_ENTERPRISE=true
  ```
- **Google AI Studio (Local Dev)**
  ```env
  GEMINI_API_KEY=your-api-key
  ```
