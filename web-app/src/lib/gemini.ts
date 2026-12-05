import { GoogleGenAI, MediaResolution } from "@google/genai";
import type { EODAgendaData } from "../components/AgendaNotebook";
import {
  GEMINI_MODELS,
  STAGE_1_TRIAGE_JSON_SCHEMA,
  STAGE_1_TRIAGE_PROMPT,
  STAGE_2_SESSION_SYNTHESIS_JSON_SCHEMA,
  STAGE_2_SESSION_SYNTHESIS_PROMPT,
  type MemorySummaryData,
  type Stage1TriageResult,
} from "./prompts";

/**
 * Strips any credit-card-like numbers, CVV/CVC tokens, or expiry dates so
 * payment details are NEVER stored in Gemini Memory Summary.
 */
export function scrubCardDetails(text: string): string {
  return text
    .replace(/\b(?:\d[ -]*?){13,19}\b/g, "[REDACTED]")
    .replace(/\b(?:CVV|CVC)\s*:?\s*\d{3,4}\b/gi, "[REDACTED]")
    .replace(/\b\d{2}\/\d{2,4}\b/g, "[REDACTED]");
}

export interface SynthesizeSessionOutput extends EODAgendaData {
  memory_summary: {
    summary: string;
    personal_intelligence_insights: string[];
  };
}

export interface SnapshotMetadata {
  timestamp: string;
  active_url: string;
  capture_surface?: string;
  tab_dwell_seconds: number;
  scroll_speed: "normal" | "fast";
  website_domain?: string | null;
}

/**
 * Vertex AI ONLY (use_vertex_ai = True). Auth = Application Default Credentials
 * (gcloud ADC locally, the service account on Cloud Run). No Gemini API key is
 * ever used: any GEMINI_API_KEY / GOOGLE_API_KEY in the environment is ignored.
 * Env: GEMINI_BACKEND=vertex, GOOGLE_CLOUD_PROJECT; optional GOOGLE_CLOUD_LOCATION (default "global").
 */
export function createGeminiClient(): GoogleGenAI {
  const backend = (process.env.GEMINI_BACKEND || "vertex").toLowerCase();
  if (backend !== "vertex") {
    throw new Error(`GEMINI_BACKEND="${backend}" is not supported: set GEMINI_BACKEND=vertex.`);
  }
  const project = process.env.GOOGLE_CLOUD_PROJECT;
  const location = process.env.GOOGLE_CLOUD_LOCATION || "global";
  if (!project) {
    throw new Error("GOOGLE_CLOUD_PROJECT must be set: Gemini runs on Vertex AI only.");
  }
  // Hide API keys while constructing so the SDK can't pick one up from env.
  const hidden: Record<string, string | undefined> = {
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
  };
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  try {
    return new GoogleGenAI({
      enterprise: true,
      project,
      location,
      // Bill quota to THIS project, not whatever quota project the local gcloud
      // ADC login happens to have set (otherwise 429s come from the wrong project).
      httpOptions: { headers: { "x-goog-user-project": project } },
    });
  } finally {
    for (const [k, v] of Object.entries(hidden)) {
      if (v !== undefined) process.env[k] = v;
    }
  }
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("429") ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    // Transient overload ("model is experiencing high demand") -> retry/fallback
    msg.includes("503") ||
    msg.includes("UNAVAILABLE") ||
    msg.includes("500") ||
    msg.includes("INTERNAL") ||
    msg.includes("high demand")
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Tries each client/model attempt in order; on a retryable error moves to the
 * next one. If all fail, waits and repeats the whole chain (backoff rounds).
 */
async function generateWithFallback(
  attempts: Array<{ client: GoogleGenAI; model: string }>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  params: { contents: any; config: any },
  backoffMs: number[] = [0, 4000, 10000, 20000],
) {
  let lastErr: unknown;
  for (const delay of backoffMs) {
    if (delay) await sleep(delay);
    for (const attempt of attempts) {
      try {
        return await attempt.client.models.generateContent({
          model: attempt.model,
          ...params,
        });
      } catch (err) {
        lastErr = err;
        if (!isQuotaError(err)) throw err;
        console.warn(
          `[gemini] ${attempt.model} failed (${String((err as Error)?.message ?? err).slice(0, 80)}), trying next...`,
        );
      }
    }
  }
  throw lastErr;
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
  const requestParams = {
    model: process.env.GEMINI_TRIAGE_MODEL || GEMINI_MODELS.triage,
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
  };

  const { model: triageModel, ...triageParams } = requestParams;
  const response = await generateWithFallback(
    [{ client: ai, model: triageModel }],
    triageParams,
  );

  if (!response.text) {
    throw new Error("Gemini triage returned an empty response.");
  }

  return JSON.parse(response.text) as Stage1TriageResult;
}

/**
 * Stage 2: Synthesize accumulated session logs + prior Gemini Memory into an EODAgendaData
 * notebook + sanitized Memory Summary using gemini-4-neon.
 */
export async function synthesizeSession(
  activityLogs: Stage1TriageResult[],
  priorMemory: MemorySummaryData[] = [],
  ai: GoogleGenAI = createGeminiClient(),
): Promise<SynthesizeSessionOutput> {
  const sanitizedMemoryContext = priorMemory.slice(-5).map((m) => ({
    updated_at: m.updated_at,
    summary: scrubCardDetails(m.summary),
    personal_intelligence_insights: m.personal_intelligence_insights.map(scrubCardDetails),
  }));

  const contents: string[] = [];
  if (sanitizedMemoryContext.length > 0) {
    contents.push(
      `Prior Gemini Memory & Personal Intelligence Context (card-free):\n${JSON.stringify(sanitizedMemoryContext, null, 2)}`,
    );
  }
  contents.push(
    `Accumulated Session Activity Log (${activityLogs.length} entries):\n${JSON.stringify(activityLogs, null, 2)}`,
  );

  const synthesisModel = process.env.GEMINI_SYNTHESIS_MODEL || GEMINI_MODELS.synthesis;
  const fallbackModel = process.env.GEMINI_TRIAGE_MODEL || GEMINI_MODELS.triage;

  const baseConfig = {
    systemInstruction: STAGE_2_SESSION_SYNTHESIS_PROMPT,
    responseMimeType: "application/json",
    responseJsonSchema: STAGE_2_SESSION_SYNTHESIS_JSON_SCHEMA,
  };

  const response = await generateWithFallback(
    [
      { client: ai, model: synthesisModel },
      { client: ai, model: fallbackModel },
    ],
    { contents, config: baseConfig },
  );

  if (!response.text) {
    throw new Error("Gemini synthesis returned an empty response.");
  }

  const parsed = JSON.parse(response.text) as SynthesizeSessionOutput;

  // Enforce zero card/payment leakage in Memory Summary before returning or persisting
  if (parsed.memory_summary) {
    parsed.memory_summary = {
      summary: scrubCardDetails(parsed.memory_summary.summary || ""),
      personal_intelligence_insights: (
        parsed.memory_summary.personal_intelligence_insights || []
      ).map(scrubCardDetails),
    };
  } else {
    parsed.memory_summary = {
      summary: "",
      personal_intelligence_insights: [],
    };
  }

  return parsed;
}
