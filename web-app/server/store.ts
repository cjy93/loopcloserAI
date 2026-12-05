/**
 * Local JSON file persistence for LoopCloser AI (`web-app/logs/`).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { MemorySummaryData, Stage1TriageResult } from "../src/lib/prompts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webAppRoot = path.resolve(__dirname, "..");

const LOGS_DIR = path.join(webAppRoot, "logs");
const LOG_FILE = path.join(LOGS_DIR, "session_activity.json");
const ARCHIVE_DIR = path.join(LOGS_DIR, "archive");
const THUMBS_FILE = path.join(LOGS_DIR, "thumbnails.json");
const MEMORY_FILE = path.join(LOGS_DIR, "memory_summary.json");
const TRACKING_FILE = path.join(LOGS_DIR, "tracking_state.json");

export interface StoredTriageEntry extends Stage1TriageResult {
  id?: string;
  recorded_date?: string;
}

export type TrackId = "eod_summary" | "half_done";
export const ALL_TRACKS: TrackId[] = ["eod_summary", "half_done"];

export interface TrackingState {
  isTracking: boolean;
  source:
    | "auto_boot"
    | "manual_start"
    | "manual_stop"
    | "auto_shutdown"
    | "voice_start"
    | "voice_stop";
  tracks: TrackId[];
  updatedAt: string;
}

export interface SnapshotListItem extends StoredTriageEntry {
  id: string;
  archived: boolean;
  thumbnail?: string;
}

function ensureLogsDir(): void {
  if (!fs.existsSync(LOGS_DIR)) {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
  }
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  ensureLogsDir();
  if (!fs.existsSync(filePath)) return fallback;
  try {
    const raw = fs.readFileSync(filePath, "utf-8").trim();
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonFile(filePath: string, data: unknown): void {
  ensureLogsDir();
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf-8");
}

function entryId(entry: StoredTriageEntry, idx: number): string {
  return entry.id || `${entry.timestamp || "ts"}_${idx}`;
}

export function firestoreProjectId(): string | undefined {
  return "local-json";
}

/** Snapshots in the current (not yet wrapped-up) session, oldest first. */
export async function readActivityLogs(): Promise<StoredTriageEntry[]> {
  const logs = readJsonFile<StoredTriageEntry[]>(LOG_FILE, []);
  return Array.isArray(logs) ? logs : [];
}

/** Every snapshot ever stored (current + archived), oldest first. */
export async function readAllHistoricalLogs(): Promise<StoredTriageEntry[]> {
  const combined: StoredTriageEntry[] = [];
  if (fs.existsSync(ARCHIVE_DIR)) {
    const files = fs
      .readdirSync(ARCHIVE_DIR)
      .filter((f) => f.endsWith(".json"))
      .sort();
    for (const file of files) {
      const parsed = readJsonFile<StoredTriageEntry[]>(
        path.join(ARCHIVE_DIR, file),
        [],
      );
      if (Array.isArray(parsed)) combined.push(...parsed);
    }
  }
  combined.push(...(await readActivityLogs()));
  return combined;
}

/** Adds a snapshot (+ optional preview); returns current-session count. */
export async function appendSnapshot(
  entry: StoredTriageEntry,
  thumbnailDataUrl?: string,
): Promise<{ id: string; count: number }> {
  const id = entry.id || crypto.randomUUID();
  const logs = await readActivityLogs();
  logs.push({ ...entry, id });
  writeJsonFile(LOG_FILE, logs);

  if (thumbnailDataUrl && thumbnailDataUrl.length < 900_000) {
    const thumbs = readJsonFile<Record<string, string>>(THUMBS_FILE, {});
    thumbs[id] = thumbnailDataUrl;
    writeJsonFile(THUMBS_FILE, thumbs);
  }
  return { id, count: logs.length };
}

/** All snapshots recorded on a given YYYY-MM-DD, with previews, oldest first. */
export async function listSnapshotsForDate(
  date: string,
): Promise<SnapshotListItem[]> {
  const thumbs = readJsonFile<Record<string, string>>(THUMBS_FILE, {});
  const items: SnapshotListItem[] = [];

  if (fs.existsSync(ARCHIVE_DIR)) {
    const files = fs
      .readdirSync(ARCHIVE_DIR)
      .filter((f) => f.endsWith(".json"))
      .sort();
    for (const file of files) {
      const parsed = readJsonFile<StoredTriageEntry[]>(
        path.join(ARCHIVE_DIR, file),
        [],
      );
      parsed.forEach((entry, i) => {
        const d = entry.recorded_date || String(entry.timestamp || "").slice(0, 10);
        if (d === date) {
          const id = entryId(entry, i);
          items.push({ ...entry, id, archived: true, thumbnail: thumbs[id] });
        }
      });
    }
  }

  const active = await readActivityLogs();
  active.forEach((entry, i) => {
    const d = entry.recorded_date || String(entry.timestamp || "").slice(0, 10);
    if (d === date) {
      const id = entryId(entry, i);
      items.push({ ...entry, id, archived: false, thumbnail: thumbs[id] });
    }
  });

  return items;
}

export async function deleteSnapshots(ids: string[]): Promise<number> {
  const idSet = new Set(ids);
  let removed = 0;

  const active = await readActivityLogs();
  const keptActive = active.filter((entry, i) => {
    const id = entryId(entry, i);
    if (idSet.has(id)) {
      removed++;
      return false;
    }
    return true;
  });
  writeJsonFile(LOG_FILE, keptActive);

  if (fs.existsSync(ARCHIVE_DIR)) {
    for (const file of fs.readdirSync(ARCHIVE_DIR).filter((f) => f.endsWith(".json"))) {
      const filePath = path.join(ARCHIVE_DIR, file);
      const parsed = readJsonFile<StoredTriageEntry[]>(filePath, []);
      const kept = parsed.filter((entry, i) => {
        const id = entryId(entry, i);
        if (idSet.has(id)) {
          removed++;
          return false;
        }
        return true;
      });
      writeJsonFile(filePath, kept);
    }
  }

  const thumbs = readJsonFile<Record<string, string>>(THUMBS_FILE, {});
  for (const id of idSet) delete thumbs[id];
  writeJsonFile(THUMBS_FILE, thumbs);

  return removed;
}

export async function deleteSnapshot(id: string): Promise<number> {
  return deleteSnapshots([id]);
}

export async function deleteSnapshotsForDate(date: string): Promise<number> {
  const items = await listSnapshotsForDate(date);
  return deleteSnapshots(items.map((item) => item.id));
}

export async function deleteAllData(): Promise<number> {
  const all = await readAllHistoricalLogs();
  writeJsonFile(LOG_FILE, []);
  writeJsonFile(THUMBS_FILE, {});
  writeJsonFile(MEMORY_FILE, []);
  if (fs.existsSync(ARCHIVE_DIR)) {
    for (const file of fs.readdirSync(ARCHIVE_DIR).filter((f) => f.endsWith(".json"))) {
      fs.unlinkSync(path.join(ARCHIVE_DIR, file));
    }
  }
  return all.length;
}

export async function archiveCurrentSession(): Promise<number> {
  return clearActivityLogsWithArchive();
}

export async function clearActivityLogsWithArchive(): Promise<number> {
  const logs = await readActivityLogs();
  if (logs.length === 0) return 0;
  if (!fs.existsSync(ARCHIVE_DIR)) {
    fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  writeJsonFile(path.join(ARCHIVE_DIR, `session_${stamp}.json`), logs);
  writeJsonFile(LOG_FILE, []);
  return logs.length;
}

export async function readMemorySummaries(): Promise<MemorySummaryData[]> {
  const memories = readJsonFile<MemorySummaryData[]>(MEMORY_FILE, []);
  return Array.isArray(memories) ? memories.slice(-30) : [];
}

export async function appendMemorySummary(entry: MemorySummaryData): Promise<void> {
  const existing = await readMemorySummaries();
  existing.push(entry);
  writeJsonFile(MEMORY_FILE, existing.slice(-30));
}

export async function clearMemorySummaries(): Promise<void> {
  writeJsonFile(MEMORY_FILE, []);
}

export async function readTrackingState(): Promise<TrackingState> {
  const fallback: TrackingState = {
    isTracking: false,
    source: "manual_stop",
    tracks: [...ALL_TRACKS],
    updatedAt: new Date().toISOString(),
  };
  const parsed = readJsonFile<Partial<TrackingState>>(TRACKING_FILE, fallback);
  return {
    ...fallback,
    ...parsed,
    tracks:
      Array.isArray(parsed.tracks) && parsed.tracks.length > 0
        ? parsed.tracks
        : [...ALL_TRACKS],
  };
}

export async function writeTrackingState(state: TrackingState): Promise<void> {
  writeJsonFile(TRACKING_FILE, state);
}
