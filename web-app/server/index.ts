import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import express, { type Request, type Response } from "express";
import cors from "cors";
import {
  scrubCardDetails,
  synthesizeSession,
  triageSnapshot,
  type SnapshotMetadata,
} from "../src/lib/gemini";
import { GEMINI_MODELS, type Stage1TriageResult } from "../src/lib/prompts";
import {
  ALL_TRACKS,
  appendMemorySummary as storeAppendMemory,
  appendSnapshot,
  archiveCurrentSession,
  clearMemorySummaries,
  deleteAllData,
  deleteSnapshot,
  deleteSnapshots,
  deleteSnapshotsForDate,
  firestoreProjectId,
  listSnapshotsForDate,
  readActivityLogs,
  readAllHistoricalLogs,
  readMemorySummaries,
  readTrackingState,
  writeTrackingState,
  type StoredTriageEntry,
  type TrackId,
  type TrackingState,
} from "./store";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webAppRoot = path.resolve(__dirname, "..");
const repoRootEnv = path.resolve(webAppRoot, "..", ".env");

// Load root .env if present (Cloud Run injects env vars directly)
if (fs.existsSync(repoRootEnv)) {
  dotenv.config({ path: repoRootEnv });
} else {
  dotenv.config();
}

const PORT = Number(process.env.PORT) || 8080;
 const DIST_DIR = path.join(webAppRoot, "dist");

async function appendMemorySummary(entry: {
  summary: string;
  personal_intelligence_insights: string[];
  updated_at?: string;
}): Promise<void> {
  await storeAppendMemory({
    summary: scrubCardDetails(entry.summary),
    personal_intelligence_insights: entry.personal_intelligence_insights.map(scrubCardDetails),
    updated_at: entry.updated_at ?? new Date().toISOString(),
  });
}

function extractIsoDate(value?: string): string {
  if (value) {
    const isoMatch = value.match(/\d{4}-\d{2}-\d{2}/);
    if (isoMatch) return isoMatch[0];
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().slice(0, 10);
    }
  }
  return new Date().toISOString().slice(0, 10);
}

const ALLOWED_STATIC_ORIGINS = new Set([
  "http://localhost:5173",
  "http://localhost:3000",
  "http://localhost:8080",
  "http://127.0.0.1:5173",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:8080",
]);

// Serialize triage/synthesize mutations to avoid races between concurrent calls
let logWriteQueue: Promise<void> = Promise.resolve();
function withLogLock<T>(fn: () => Promise<T> | T): Promise<T> {
  const run = logWriteQueue.then(() => fn());
  logWriteQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

const isIsoDate = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

const app = express();

app.use(
  cors({
    origin: (origin, callback) => {
      if (
        !origin ||
        origin.startsWith("chrome-extension://") ||
        origin.endsWith(".run.app") ||
        ALLOWED_STATIC_ORIGINS.has(origin)
      ) {
        callback(null, true);
      } else {
        callback(new Error(`Origin ${origin} not allowed by CORS`));
      }
    },
    methods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);

// Snapshots are base64-encoded JPEGs; allow up to 15MB payloads
app.use(express.json({ limit: "15mb" }));

app.get("/api/health", (_req: Request, res: Response) => {
  res.json({
    ok: true,
    modelTriage: GEMINI_MODELS.triage,
    modelSynthesis: GEMINI_MODELS.synthesis,
    gemini: `${process.env.GEMINI_BACKEND || "vertex"}:${process.env.GOOGLE_CLOUD_PROJECT ?? "unset"}/${process.env.GOOGLE_CLOUD_LOCATION || "global"}`,
    storage: "json:web-app/logs",
  });
});

app.get("/api/memory", async (_req: Request, res: Response) => {
  try {
    res.json({ ok: true, memories: await readMemorySummaries() });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.delete("/api/memory", async (_req: Request, res: Response) => {
  try {
    await clearMemorySummaries();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.get("/api/tracking/status", async (_req: Request, res: Response) => {
  try {
    res.json({ ok: true, ...(await readTrackingState()) });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/tracking/start", async (req: Request, res: Response) => {
  try {
    const current = await readTrackingState();
    const requestedTracks = Array.isArray(req.body?.tracks)
      ? req.body.tracks.filter((t: unknown): t is TrackId => ALL_TRACKS.includes(t as TrackId))
      : current.tracks;
    const source = req.body?.source === "voice_start" ? "voice_start" : "manual_start";
    const next: TrackingState = {
      isTracking: true,
      source,
      tracks: requestedTracks.length > 0 ? requestedTracks : [...ALL_TRACKS],
      updatedAt: new Date().toISOString(),
    };
    await writeTrackingState(next);
    res.json({ ok: true, ...next });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.post("/api/tracking/stop", async (req: Request, res: Response) => {
  try {
    const current = await readTrackingState();
    const source = req.body?.source === "voice_stop" ? "voice_stop" : "manual_stop";
    const next: TrackingState = {
      isTracking: false,
      source,
      tracks: current.tracks,
      updatedAt: new Date().toISOString(),
    };
    await writeTrackingState(next);
    res.json({ ok: true, ...next });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

// ---- Screenshot history: preview by day & delete ----
app.get("/api/snapshots", async (req: Request, res: Response) => {
  try {
    const date = req.query.date;
    if (!isIsoDate(date)) {
      res.status(400).json({ ok: false, error: "Query ?date=YYYY-MM-DD is required." });
      return;
    }
    res.json({ ok: true, date, snapshots: await listSnapshotsForDate(date) });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

// Bulk delete of user-selected snapshots: { ids: string[] }
app.post("/api/snapshots/delete", async (req: Request, res: Response) => {
  try {
    const ids: string[] = Array.isArray(req.body?.ids)
      ? req.body.ids.filter((v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length < 200)
      : [];
    if (ids.length === 0) {
      res.status(400).json({ ok: false, error: "Body { ids: string[] } is required." });
      return;
    }
    const deleted = await withLogLock(() => deleteSnapshots(ids));
    res.json({ ok: true, deleted });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.delete("/api/snapshots/:id", async (req: Request, res: Response) => {
  try {
    const deleted = await withLogLock(() => deleteSnapshot(req.params.id));
    res.json({ ok: true, deleted });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.delete("/api/snapshots", async (req: Request, res: Response) => {
  try {
    const date = req.query.date;
    if (!isIsoDate(date)) {
      res.status(400).json({ ok: false, error: "Query ?date=YYYY-MM-DD is required." });
      return;
    }
    const deleted = await withLogLock(() => deleteSnapshotsForDate(date));
    res.json({ ok: true, deleted });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.delete("/api/data", async (_req: Request, res: Response) => {
  try {
    const deleted = await withLogLock(() => deleteAllData());
    res.json({ ok: true, deleted });
  } catch (err) {
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

app.get("/api/logs/dates", async (_req: Request, res: Response) => {
  try {
    const allLogs = await readAllHistoricalLogs();
    const counts = new Map<string, number>();
    for (const entry of allLogs) {
      const dateKey = entry.recorded_date || extractIsoDate(entry.timestamp);
      counts.set(dateKey, (counts.get(dateKey) || 0) + 1);
    }
    const dates = Array.from(counts.entries())
      .map(([date, count]) => ({ date, count }))
      .sort((a, b) => b.date.localeCompare(a.date));
    res.json({ ok: true, dates });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to list historical dates";
    res.status(500).json({ ok: false, error: message });
  }
});

app.get("/api/logs/status", async (_req: Request, res: Response) => {
  try {
    const logs = await readActivityLogs();
    const lastTimestamp =
      logs.length > 0 ? logs[logs.length - 1].timestamp : null;
    res.json({
      count: logs.length,
      lastTimestamp,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to read activity logs";
    res.status(500).json({ ok: false, error: message });
  }
});

app.post("/api/triage", async (req: Request, res: Response) => {
  try {
    const { safeImageBase64, thumbnailBase64, metadata } = req.body as {
      safeImageBase64?: string;
      thumbnailBase64?: string;
      metadata?: SnapshotMetadata;
    };

    if (!safeImageBase64 || typeof safeImageBase64 !== "string") {
      res.status(400).json({
        ok: false,
        error: "Missing or invalid 'safeImageBase64' in request body.",
      });
      return;
    }

    if (!metadata || typeof metadata !== "object") {
      res.status(400).json({
        ok: false,
        error: "Missing or invalid 'metadata' in request body.",
      });
      return;
    }

    let entry: Stage1TriageResult;
    let triageWarning: string | undefined;
    try {
      entry = await triageSnapshot(safeImageBase64, metadata);
    } catch (geminiErr) {
      const msg = geminiErr instanceof Error ? geminiErr.message : String(geminiErr);
      if (/429|RESOURCE_EXHAUSTED|503|UNAVAILABLE/.test(msg)) {
        triageWarning = "Vertex AI hit 429/503 capacity limit; saved snapshot metadata locally.";
        let site = "Entire Screen";
        try {
          if (!metadata.active_url.startsWith("screen-capture://")) {
            site = new URL(metadata.active_url).hostname || site;
          }
        } catch {
          // ignore invalid url
        }
        entry = {
          timestamp: metadata.timestamp || new Date().toISOString(),
          app_or_site: site,
          activity_summary: `Active on ${site} (${metadata.tab_dwell_seconds}s dwell, ${metadata.scroll_speed} scroll)`,
          completion_status:
            metadata.tab_dwell_seconds < 25
              ? "skimmed_too_fast"
              : metadata.tab_dwell_seconds > 120
                ? "completed"
                : "half_done",
          is_transitional: false,
          whatsapp_analysis: {
            is_whatsapp: site.includes("whatsapp"),
            potentially_missed_messages: [],
            extracted_todos: [],
          },
        };
      } else {
        throw geminiErr;
      }
    }

    // Pass-through screens (loading, redirects, search results...) are not stored
    if (entry.is_transitional) {
      res.json({ ok: true, skipped: true, reason: "transitional", entry });
      return;
    }

    const storedEntry: StoredTriageEntry = {
      ...entry,
      recorded_date: extractIsoDate(metadata.timestamp || entry.timestamp),
    };

    const { id, count: totalLogged } = await withLogLock(() =>
      appendSnapshot(
        storedEntry,
        typeof thumbnailBase64 === "string" ? thumbnailBase64 : undefined,
      ),
    );

    res.json({
      ok: true,
      id,
      entry: storedEntry,
      totalLogged,
      ...(triageWarning ? { warning: triageWarning } : {}),
    });
  } catch (err) {
    console.error("[POST /api/triage] Error:", err);
    const message =
      err instanceof Error ? err.message : "Triage processing failed.";
    res.status(500).json({ ok: false, error: message });
  }
});

app.post("/api/synthesize", async (req: Request, res: Response) => {
  try {
    const requestedDates: string[] = Array.isArray(req.body?.dates)
      ? req.body.dates.filter((d: unknown): d is string => typeof d === "string" && d.trim().length > 0)
      : [];

    const logs = await withLogLock(() => {
      if (requestedDates.length > 0) {
        const dateSet = new Set(requestedDates.map((d) => d.trim()));
        return readAllHistoricalLogs().then((all) => all.filter((entry) => {
          const entryDate = entry.recorded_date || extractIsoDate(entry.timestamp);
          return dateSet.has(entryDate);
        }));
      }
      return readActivityLogs();
    });

    if (logs.length === 0) {
      res.status(400).json({
        ok: false,
        error:
          requestedDates.length > 0
            ? `No logged activity found for selected date(s): ${requestedDates.join(", ")}.`
            : "No session activity logs found yet. Capture snapshots with the extension first.",
      });
      return;
    }

    const priorMemory = await readMemorySummaries();
    let agenda;
    try {
      agenda = await synthesizeSession(logs, priorMemory);
    } catch (geminiErr) {
      const msg = geminiErr instanceof Error ? geminiErr.message : String(geminiErr);
      if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") || msg.includes("503") || msg.includes("UNAVAILABLE")) {
        // Deterministic local synthesis fallback when all Gemini 4 endpoints hit 429 quota
        const halfDone = logs
          .filter((l) => l.completion_status === "half_done")
          .map((l) => ({
            task: l.activity_summary,
            app: l.app_or_site,
            last_seen: l.timestamp,
          }));
        const completed = logs
          .filter((l) => l.completion_status === "completed")
          .map((l) => `${l.app_or_site}: ${l.activity_summary}`);
        const skims = logs
          .filter((l) => l.completion_status === "skimmed_too_fast")
          .map((l) => ({
            title: l.activity_summary || l.app_or_site,
            url: l.app_or_site.startsWith("http") ? l.app_or_site : `https://${l.app_or_site}`,
            dwell_seconds: 15,
          }));
        const missedWa = logs.flatMap((l) =>
          (l.whatsapp_analysis?.potentially_missed_messages || []).map((m) => ({
            sender: "WhatsApp",
            snippet: m,
          })),
        );
        const waTodos = logs.flatMap((l) => l.whatsapp_analysis?.extracted_todos || []);
        const sites = Array.from(new Set(logs.map((l) => l.app_or_site)));

        agenda = {
          half_done_tasks: halfDone,
          whatsapp_missed_and_todos: {
            missed_messages: missedWa,
            knowledge_and_task_todos: waTodos,
          },
          quick_skims_to_revisit: skims,
          daily_accomplishments_summary:
            completed.length > 0
              ? completed
              : logs.map((l) => `${l.app_or_site}: ${l.activity_summary}`),
          memory_summary: {
            summary: `Synthesized ${logs.length} captured snapshot(s) across ${sites.join(", ")}.`,
            personal_intelligence_insights: [
              `Active apps/sites: ${sites.join(", ")}`,
              `Half-done items: ${halfDone.length}, Quick skims: ${skims.length}`,
            ],
          },
        };
      } else {
        throw geminiErr;
      }
    }

    if (agenda.memory_summary && (agenda.memory_summary.summary || agenda.memory_summary.personal_intelligence_insights.length > 0)) {
      await appendMemorySummary({
        summary: agenda.memory_summary.summary,
        personal_intelligence_insights:
          agenda.memory_summary.personal_intelligence_insights,
        updated_at: new Date().toISOString(),
      });
    }

    const clearAfter =
      requestedDates.length === 0 &&
      (req.query.clearAfter === "true" || req.body?.clearAfter === true);

    if (clearAfter) {
      await withLogLock(() => archiveCurrentSession());
    }

    res.json(agenda);
  } catch (err) {
    console.error("[POST /api/synthesize] Error:", err);
    const message =
      err instanceof Error ? err.message : "Session synthesis failed.";
    res.status(500).json({ ok: false, error: message });
  }
});

// Return 404 JSON for unmatched /api/* routes before SPA fallback
app.use("/api", (_req: Request, res: Response) => {
  res.status(404).json({ ok: false, error: "API route not found." });
});

const shouldServeStatic =
  process.env.NODE_ENV === "production" || fs.existsSync(DIST_DIR);

if (shouldServeStatic && fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get("*", (_req: Request, res: Response) => {
    res.sendFile(path.join(DIST_DIR, "index.html"));
  });
}

app.listen(PORT, "0.0.0.0", () => {
  console.log(
    `LoopCloser AI server listening on http://0.0.0.0:${PORT} (triage=${GEMINI_MODELS.triage}, synthesis=${GEMINI_MODELS.synthesis})`,
  );
});
