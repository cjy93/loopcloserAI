import { GoogleGenAI, MediaResolution } from "@google/genai";
import type { EODAgendaData } from "../components/AgendaNotebook";
import {
  GEMINI_MODELS,
  STAGE_1_TRIAGE_JSON_SCHEMA,
  STAGE_1_TRIAGE_PROMPT,
  STAGE_2_SESSION_SYNTHESIS_JSON_SCHEMA,
  STAGE_2_SESSION_SYNTHESIS_PROMPT,
  type Stage1TriageResult,
} from "./prompts";

export interface SnapshotMetadata {
  timestamp: string;
  active_url: string;
  tab_dwell_seconds: number;
  scroll_speed: "normal" | "fast";
  card_detected_flag: boolean;
  website_domain?: string | null;
}

/**
 * Creates a unified @google/genai client configured via environment variables:
 * - Gemini platform / Cloud Run (ADC): GOOGLE_GENAI_USE_ENTERPRISE=true, GOOGLE_CLOUD_PROJECT, GOOGLE_CLOUD_LOCATION="global"
 * - Gemini platform (Express Mode): GOOGLE_GENAI_USE_ENTERPRISE=true, GOOGLE_API_KEY (without project/location)
 * - Google AI Studio fallback: GEMINI_API_KEY
 */
export function createGeminiClient(): GoogleGenAI {
  const useEnterprise = process.env.GOOGLE_GENAI_USE_ENTERPRISE === "true";
  const project = process.env.GOOGLE_CLOUD_PROJECT;
  const location = process.env.GOOGLE_CLOUD_LOCATION || "global";

  if (useEnterprise && project) {
    return new GoogleGenAI({
      enterprise: true,
      project,
      location,
    });
  }

  if (useEnterprise && process.env.GOOGLE_API_KEY) {
    return new GoogleGenAI({
      enterprise: true,
      apiKey: process.env.GOOGLE_API_KEY,
    });
  }

  return new GoogleGenAI();
}

function stripDataUrlPrefix(base64OrDataUrl: string): string {
  const commaIdx = base64OrDataUrl.indexOf(",");
  return commaIdx !== -1 ? base64OrDataUrl.slice(commaIdx + 1) : base64OrDataUrl;
}

/**
 * Stage 1: Analyze a single privacy-redacted screenshot + metadata using gemini-4-hydrogen.
 */
export async function triageSnapshot(
  safeImageBase64: string,
  metadata: SnapshotMetadata,
  ai: GoogleGenAI = createGeminiClient(),
): Promise<Stage1TriageResult> {
  const response = await ai.models.generateContent({
    model: GEMINI_MODELS.triage,
    contents: [
      {
        inlineData: {
          mimeType: "image/jpeg",
          data: stripDataUrlPrefix(safeImageBase64),
        },
      },
      `Snapshot Metadata JSON:\n${JSON.stringify(metadata, null, 2)}`,
    ],
    config: {
      systemInstruction: STAGE_1_TRIAGE_PROMPT,
      mediaResolution: MediaResolution.MEDIA_RESOLUTION_MEDIUM,
      responseMimeType: "application/json",
      responseJsonSchema: STAGE_1_TRIAGE_JSON_SCHEMA,
    },
  });

  if (!response.text) {
    throw new Error("Gemini triage returned an empty response.");
  }

  return JSON.parse(response.text) as Stage1TriageResult;
}

/**
 * Stage 2: Synthesize accumulated session logs into an EODAgendaData notebook using gemini-4-neon.
 */
export async function synthesizeSession(
  activityLogs: Stage1TriageResult[],
  ai: GoogleGenAI = createGeminiClient(),
): Promise<EODAgendaData> {
  const response = await ai.models.generateContent({
    model: GEMINI_MODELS.synthesis,
    contents: [
      `Accumulated Session Activity Log (${activityLogs.length} entries):\n${JSON.stringify(activityLogs, null, 2)}`,
    ],
    config: {
      systemInstruction: STAGE_2_SESSION_SYNTHESIS_PROMPT,
      responseMimeType: "application/json",
      responseJsonSchema: STAGE_2_SESSION_SYNTHESIS_JSON_SCHEMA,
    },
  });

  if (!response.text) {
    throw new Error("Gemini synthesis returned an empty response.");
  }

  return JSON.parse(response.text) as EODAgendaData;
}
