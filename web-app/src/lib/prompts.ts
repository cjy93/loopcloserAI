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
  whatsapp_analysis: {
    is_whatsapp: boolean;
    potentially_missed_messages: string[];
    extracted_todos: string[];
  };
  card_cleanup_flag: {
    detected: boolean;
    website_domain: string | null;
    reason: string;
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
    card_cleanup_flag: {
      type: "object",
      properties: {
        detected: { type: "boolean" },
        website_domain: { type: ["string", "null"] },
        reason: { type: "string" },
      },
      required: ["detected", "website_domain", "reason"],
    },
  },
  required: [
    "timestamp",
    "app_or_site",
    "activity_summary",
    "completion_status",
    "whatsapp_analysis",
    "card_cleanup_flag",
  ],
} as const;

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
    card_removal_reminders: {
      type: "array",
      items: {
        type: "object",
        properties: {
          domain: { type: "string" },
          reason: { type: "string" },
          captured_at: { type: "string" },
        },
        required: ["domain", "reason", "captured_at"],
      },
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
  },
  required: [
    "half_done_tasks",
    "whatsapp_missed_and_todos",
    "card_removal_reminders",
    "quick_skims_to_revisit",
    "daily_accomplishments_summary",
  ],
} as const;

export const STAGE_1_TRIAGE_PROMPT = `
You are an executive cognitive assistant analyzing a user's laptop activity snapshot captured during an active session (which starts automatically upon system boot or wake from sleep).
Input includes:
1. Privacy-redacted screenshot(s) (solid black boxes indicate locally redacted sensitive payment info—NEVER attempt to guess or reconstruct redacted digits).
2. Metadata JSON: { timestamp, active_url, tab_dwell_seconds, scroll_speed, card_detected_flag }.

Analyze the snapshot and return ONLY valid JSON matching this schema:
{
  "timestamp": "string (include date and time for multi-day session tracking)",
  "app_or_site": "string",
  "activity_summary": "1-sentence description of what the user was doing",
  "completion_status": "completed | half_done | skimmed_too_fast",
  "whatsapp_analysis": {
    "is_whatsapp": boolean,
    "potentially_missed_messages": ["sender + short summary of unread or fast-scrolled text"],
    "extracted_todos": ["actionable tasks or key knowledge points worth saving"]
  },
  "card_cleanup_flag": {
    "detected": boolean,
    "website_domain": "string or null",
    "reason": "e.g., Free trial signup or one-time checkout detected"
  }
}

Rules:
- If scroll_speed is "fast" on WhatsApp, prioritize catching unread badges or dense messages the user scrolled past without replying.
- If tab_dwell_seconds > 120 on an article/doc, set completion_status to "completed".
- If card_detected_flag is true, log ONLY the website_domain for future card removal reminders. Never store personal financial details.
`;

export const STAGE_2_SESSION_SYNTHESIS_PROMPT = `
You are generating an On-Demand Cognitive Agenda Notebook from a user's accumulated laptop activity log spanning from system boot/wake until the user clicked "Wrap Up & Analyze" (which may cover a single work session or span across multiple days and sleep/restart cycles).

Cross-reference earlier events with later events across the entire session timeline—if a task, email, or WhatsApp reply was left unfinished on Day 1 or earlier in the session, but completed later before wrap-up, mark it COMPLETED and move it to the accomplishments summary rather than flagging it as half-done.

Organize the output into strictly 5 sections in valid JSON matching the EODAgendaData interface:
1. "half_done_tasks": Tasks, documents, emails, or forms started halfway and still left unfinished at the time of wrap-up. Include what remains incomplete and the last active date/timestamp.
2. "whatsapp_missed_and_todos": 
   - "missed_messages": Messages scrolled past too fast or still left unaddressed across the session.
   - "knowledge_and_task_todos": Separate to-do list extracted from task-heavy or knowledge-heavy WhatsApp chats.
3. "card_removal_reminders": Websites where credit card details were entered during this session, reminding the user to remove card info or cancel before trial renewal. (Must contain ZERO card numbers).
4. "quick_skims_to_revisit": Articles or links from browsing history opened briefly (<25s) and clicked away too fast without returning to finish.
5. "daily_accomplishments_summary": A clean list of everything actually completed across the session (including full articles read >120s and resolved tasks).

Tone: Crisp, actionable, supportive, and concise.
`;
