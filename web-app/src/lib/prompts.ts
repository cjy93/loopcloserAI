// Verified Gemini 4 model IDs from Google's gemini-api skill (never use deprecated gemini-2.5/2.0/1.5 or generic "gemini-4")
export const GEMINI_MODELS = {
  /** Fast, balanced multimodal model (1M ctx) for periodic screenshot triage */
  triage: "gemini-4-hydrogen",
  /** Complex reasoning model (1M ctx, long-term GA) for multi-day cross-session synthesis */
  synthesis: "gemini-4-neon",
} as const;

export interface Stage1TriageResult {
  timestamp: string;
  app_or_site: string;
  activity_summary: string;
  completion_status: "completed" | "half_done" | "skimmed_too_fast";
  /** true = loading/redirect/search-results/menu screen passed through on the way somewhere; not stored */
  is_transitional?: boolean;
  whatsapp_analysis: {
    is_whatsapp: boolean;
    potentially_missed_messages: string[];
    extracted_todos: string[];
  };
}

export const STAGE_1_TRIAGE_JSON_SCHEMA = {
  type: "object",
  properties: {
    timestamp: {
      type: "string",
      description: "Date and time of the snapshot for multi-day session tracking",
    },
    app_or_site: { type: "string" },
    activity_summary: {
      type: "string",
      description: "1-sentence description of what the user was doing",
    },
    completion_status: {
      type: "string",
      enum: ["completed", "half_done", "skimmed_too_fast"],
    },
    is_transitional: {
      type: "boolean",
      description:
        "true if this is a pass-through screen (loading, redirect, login, search results, menus, app switcher, new empty tab) rather than a page the user landed on to read or work",
    },
    whatsapp_analysis: {
      type: "object",
      properties: {
        is_whatsapp: { type: "boolean" },
        potentially_missed_messages: {
          type: "array",
          items: { type: "string" },
        },
        extracted_todos: {
          type: "array",
          items: { type: "string" },
        },
      },
      required: ["is_whatsapp", "potentially_missed_messages", "extracted_todos"],
    },
  },
  required: [
    "timestamp",
    "app_or_site",
    "activity_summary",
    "completion_status",
    "is_transitional",
    "whatsapp_analysis",
  ],
} as const;

export interface MemorySummaryData {
  summary: string;
  personal_intelligence_insights: string[];
  updated_at: string;
}

export const STAGE_2_SESSION_SYNTHESIS_JSON_SCHEMA = {
  type: "object",
  properties: {
    half_done_tasks: {
      type: "array",
      items: {
        type: "object",
        properties: {
          task: { type: "string" },
          app: { type: "string" },
          last_seen: { type: "string" },
        },
        required: ["task", "app", "last_seen"],
      },
    },
    whatsapp_missed_and_todos: {
      type: "object",
      properties: {
        missed_messages: {
          type: "array",
          items: {
            type: "object",
            properties: {
              sender: { type: "string" },
              snippet: { type: "string" },
            },
            required: ["sender", "snippet"],
          },
        },
        knowledge_and_task_todos: {
          type: "array",
          items: { type: "string" },
        },
      },
      required: ["missed_messages", "knowledge_and_task_todos"],
    },
    quick_skims_to_revisit: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          url: { type: "string" },
          dwell_seconds: { type: "number" },
        },
        required: ["title", "url", "dwell_seconds"],
      },
    },
    daily_accomplishments_summary: {
      type: "array",
      items: { type: "string" },
    },
    memory_summary: {
      type: "object",
      description:
        "Gemini Memory & Personal Intelligence summary of ongoing projects, work habits, and cross-session context. MUST contain ZERO credit card, CVV, expiry, or payment details.",
      properties: {
        summary: { type: "string" },
        personal_intelligence_insights: {
          type: "array",
          items: { type: "string" },
        },
      },
      required: ["summary", "personal_intelligence_insights"],
    },
  },
  required: [
    "half_done_tasks",
    "whatsapp_missed_and_todos",
    "quick_skims_to_revisit",
    "daily_accomplishments_summary",
    "memory_summary",
  ],
} as const;

export const STAGE_1_TRIAGE_PROMPT = `
You are an executive cognitive assistant analyzing a user's laptop activity snapshot captured during an active session (which starts automatically upon system boot or wake from sleep).
You are a screen-monitoring assistant. Input includes:
1. A screenshot of the user's ENTIRE SCREEN (or the window/tab they chose to share), which may show any desktop app (Word, Excel, Outlook, VS Code, Slack, WhatsApp, a PDF viewer, etc.) or any website.
2. Metadata JSON: { timestamp, active_url, capture_surface, tab_dwell_seconds, scroll_speed }.
   - active_url "screen-capture://monitor|window|browser" means there is NO real URL: identify the app or site purely from what is visible (window title bar, browser address bar, tabs, logos, taskbar/dock highlight).

Analyze the snapshot and return ONLY valid JSON matching this schema:
{
  "timestamp": "string (include date and time for multi-day session tracking)",
  "app_or_site": "string",
  "activity_summary": "1-sentence description of what the user was doing",
  "completion_status": "completed | half_done | skimmed_too_fast",
  "is_transitional": boolean,
  "whatsapp_analysis": {
    "is_whatsapp": boolean,
    "potentially_missed_messages": ["sender + short summary of unread or fast-scrolled text"],
    "extracted_todos": ["actionable tasks or key knowledge points worth saving"]
  }
}

Rules:
- LANDING PAGES ONLY: the app only sends a snapshot after the screen has been stable for >=10s, but if the screen is still a pass-through screen (loading spinner, redirect, sign-in, search results list, launcher/menu, blank new tab, file picker), set "is_transitional": true. Otherwise false.
- completion_status — judge from on-screen evidence of what the user was trying to do on the page they LANDED on:
  * "completed": the goal is visibly done. Examples: email sent ("Message sent", item in Sent folder, compose window closed after send); article/paper scrolled to the end, references or conclusion visible; prices/fares/search results for a lookup task (e.g. air tickets, hotel, product prices) were viewed — checking prices counts as done; form submitted/confirmation page; document saved/shared; message replied to; video finished.
  * "half_done": the user started but did not finish. Examples: email/doc/form being drafted or unsent; paper/article partway through (scrollbar in the middle, still on intro/body sections); checkout or booking flow stopped before confirmation; chat with an unanswered message.
  * "skimmed_too_fast": opened only briefly (tab_dwell_seconds < 25) without meaningful reading or work.
- Focus on the FOREGROUND window the user is actively working in (focused/topmost window, highlighted taskbar icon, cursor or text caret location). Name it concretely in app_or_site, e.g. "Microsoft Word – Q3_Report.docx" or "Gmail (mail.google.com)".
- If a browser is visible, read the domain from its address bar and the page title from the active tab.
- Ignore the LoopCloser AI dashboard (localhost:5173) and screen-sharing indicator bars when other content is visible. If the LoopCloser dashboard is the main thing on screen, set "is_transitional": true (it is not user work).
- activity_summary must describe the actual task content (document title, email subject, chat name, code file), not just "using an app".
- If scroll_speed is "fast" on WhatsApp, prioritize catching unread badges or dense messages the user scrolled past without replying.
- If tab_dwell_seconds > 120 on an article/doc, set completion_status to "completed".
`;

export const STAGE_2_SESSION_SYNTHESIS_PROMPT = `
You are generating an On-Demand Cognitive Agenda Notebook from a user's accumulated laptop activity log spanning from system boot/wake until the user clicked "Wrap Up & Analyze" (which may cover a single work session or span across multiple days and sleep/restart cycles).

Cross-reference earlier events with later events across the entire session timeline—if a task, email, or WhatsApp reply was left unfinished on Day 1 or earlier in the session, but completed later before wrap-up, mark it COMPLETED and move it to the accomplishments summary rather than flagging it as half-done.

Organize the output into strictly 5 sections in valid JSON matching the EODAgendaData interface + Memory Summary:
1. "half_done_tasks": Tasks, documents, emails, or forms started halfway and still left unfinished at the time of wrap-up. Include what remains incomplete and the last active date/timestamp.
2. "whatsapp_missed_and_todos": 
   - "missed_messages": Messages scrolled past too fast or still left unaddressed across the session.
   - "knowledge_and_task_todos": Separate to-do list extracted from task-heavy or knowledge-heavy WhatsApp chats.
CLASSIFICATION RULES (apply strictly):
- Only LANDED pages matter. Ignore pass-through / transitional entries (loading screens, redirects, search result lists, menus, the LoopCloser dashboard) — never list them anywhere.
- Group consecutive snapshots of the same page/document/task into ONE item and judge it by its LATEST state.
- "half_done_tasks" = anything read or worked on only part way and not finished later: papers/articles read halfway, unsent email drafts, unfinished documents/forms, bookings abandoned before confirmation.
- "daily_accomplishments_summary" = everything finished: emails sent, papers/articles read to the end, price checks done (e.g. "Checked air ticket prices SIN→TYO on Google Flights"), forms submitted, documents completed, replies sent. Write each as a concrete past-tense line naming the item.
- An item must NEVER appear in both half_done_tasks and daily_accomplishments_summary.

3. "quick_skims_to_revisit": Articles or links from browsing history opened briefly (<25s) and clicked away too fast without returning to finish.
4. "daily_accomplishments_summary": A clean list of everything actually completed across the session (including full articles read >120s and resolved tasks).
5. "memory_summary": Using Gemini Memory & Personal Intelligence, synthesize a concise "summary" and "personal_intelligence_insights" (ongoing projects, focus areas, recurring contacts, and work patterns across days). STRICT PRIVACY RULE: Never store any credit card, CVV, expiry, or payment details into Memory Summary.

Tone: Crisp, actionable, supportive, and concise.
`;
