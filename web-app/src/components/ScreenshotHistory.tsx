import React, { useCallback, useEffect, useMemo, useState } from "react";

interface SnapshotItem {
  id: string;
  timestamp: string;
  app_or_site: string;
  activity_summary: string;
  completion_status: "completed" | "half_done" | "skimmed_too_fast";
  recorded_date?: string;
  archived: boolean;
  thumbnail?: string;
}

interface DateCount {
  date: string;
  count: number;
}

interface Props {
  /** Called after any delete so the parent can refresh counts/date pills. */
  onDataChanged: () => void;
}

const STATUS_STYLE: Record<SnapshotItem["completion_status"], string> = {
  completed: "bg-[#6FA66A] text-[#FFFDF8]",
  half_done: "bg-[#F2B84B] text-[#5A3A00]",
  skimmed_too_fast: "bg-[#E3F3F1] text-[#2A6A63]",
};

const STATUS_LABEL: Record<SnapshotItem["completion_status"], string> = {
  completed: "✅ End-of-day",
  half_done: "⏳ Half-way",
  skimmed_too_fast: "👀 Skimmed",
};

function formatDay(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  if (Number.isNaN(d.getTime())) return date;
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const label = d.toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  if (d.toDateString() === today.toDateString()) return `Today · ${label}`;
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday · ${label}`;
  return label;
}

function formatTime(ts: string): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/** Two-click button: first click arms, second click (within 4s) confirms. */
function ConfirmButton({
  label,
  confirmLabel,
  onConfirm,
  className,
  disabled,
}: {
  label: string;
  confirmLabel: string;
  onConfirm: () => void;
  className: string;
  disabled?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), 4000);
    return () => window.clearTimeout(t);
  }, [armed]);
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else {
          setArmed(true);
        }
      }}
      className={`${className} ${armed ? "ring-2 ring-[#D64C4C]" : ""} disabled:opacity-50 disabled:cursor-not-allowed`}
    >
      {armed ? confirmLabel : label}
    </button>
  );
}

export default function ScreenshotHistory({ onDataChanged }: Props) {
  const [dates, setDates] = useState<DateCount[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [byDay, setByDay] = useState<Record<string, SnapshotItem[]>>({});
  const [loadingDays, setLoadingDays] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loadingDates, setLoadingDates] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<SnapshotItem | null>(null);

  const loadDay = useCallback(async (date: string) => {
    setLoadingDays((s) => new Set(s).add(date));
    try {
      const r = await fetch(`/api/snapshots?date=${encodeURIComponent(date)}`);
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
      setByDay((m) => ({ ...m, [date]: Array.isArray(data.snapshots) ? data.snapshots : [] }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load screenshots.");
    } finally {
      setLoadingDays((s) => {
        const n = new Set(s);
        n.delete(date);
        return n;
      });
    }
  }, []);

  const loadDates = useCallback(async () => {
    setLoadingDates(true);
    try {
      const r = await fetch("/api/logs/dates");
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
      const list: DateCount[] = Array.isArray(data.dates) ? data.dates : [];
      setDates(list);
      return list;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load dates.");
      return [] as DateCount[];
    } finally {
      setLoadingDates(false);
    }
  }, []);

  // First load: open the most recent day
  useEffect(() => {
    loadDates().then((list) => {
      if (list[0]) {
        setExpanded(new Set([list[0].date]));
        loadDay(list[0].date);
      }
    });
  }, [loadDates, loadDay]);

  function toggleDay(date: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(date)) {
        next.delete(date);
      } else {
        next.add(date);
        if (!byDay[date]) loadDay(date);
      }
      return next;
    });
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectDay(date: string) {
    const ids = (byDay[date] || []).map((s) => s.id);
    setSelected((prev) => {
      const next = new Set(prev);
      const allOn = ids.length > 0 && ids.every((id) => next.has(id));
      ids.forEach((id) => (allOn ? next.delete(id) : next.add(id)));
      return next;
    });
  }

  const selectedPerDay = useMemo(() => {
    const m: Record<string, number> = {};
    for (const [date, shots] of Object.entries(byDay)) {
      m[date] = shots.filter((s) => selected.has(s.id)).length;
    }
    return m;
  }, [byDay, selected]);

  async function afterDelete(datesToReload: string[]) {
    setPreview(null);
    const list = await loadDates();
    const remaining = new Set(list.map((d) => d.date));
    setByDay((m) => {
      const next: Record<string, SnapshotItem[]> = {};
      for (const [k, v] of Object.entries(m)) if (remaining.has(k)) next[k] = v;
      return next;
    });
    for (const d of datesToReload) if (remaining.has(d)) await loadDay(d);
    onDataChanged();
  }

  async function request(url: string, init: RequestInit) {
    const r = await fetch(url, init);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
    return data;
  }

  async function deleteSelected() {
    if (selected.size === 0) return;
    setBusy(true);
    setError(null);
    try {
      const ids = Array.from(selected);
      await request("/api/snapshots/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      const affected = Object.entries(byDay)
        .filter(([, shots]) => shots.some((s) => selected.has(s.id)))
        .map(([d]) => d);
      setSelected(new Set());
      await afterDelete(affected);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteDay(date: string) {
    setBusy(true);
    setError(null);
    try {
      await request(`/api/snapshots?date=${encodeURIComponent(date)}`, { method: "DELETE" });
      const ids = new Set((byDay[date] || []).map((s) => s.id));
      setSelected((prev) => new Set([...prev].filter((id) => !ids.has(id))));
      await afterDelete([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteEverything() {
    setBusy(true);
    setError(null);
    try {
      await request("/api/data", { method: "DELETE" });
      setSelected(new Set());
      setByDay({});
      await afterDelete([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed.");
    } finally {
      setBusy(false);
    }
  }

  const totalShots = dates.reduce((n, d) => n + d.count, 0);

  return (
    <section className="space-y-5">
      {/* Header + bulk actions */}
      <div className="card-paper p-6 space-y-4 sticky top-2 z-20">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span className="pill bg-[#E3F3F1] text-[#2A6A63] mb-1.5">Stored in Firebase</span>
            <h2 className="text-2xl font-bold text-[#2F4F4B]">🗂️ Screenshot History</h2>
            <p className="text-sm font-semibold text-[#4A6B66]">
              {totalShots} snapshot{totalShots === 1 ? "" : "s"} across {dates.length} day
              {dates.length === 1 ? "" : "s"}. Tick the snapshots you want to remove, then press
              Delete selected.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selected.size > 0 && (
              <button
                type="button"
                onClick={() => setSelected(new Set())}
                className="pill bg-[#FFF7EA] text-[#2F4F4B] cursor-pointer"
              >
                Clear selection
              </button>
            )}
            <ConfirmButton
              label={`🗑️ Delete selected (${selected.size})`}
              confirmLabel={`Click again to delete ${selected.size}`}
              onConfirm={deleteSelected}
              disabled={busy || selected.size === 0}
              className="btn-tactile btn-tactile-red text-xs"
            />
            <ConfirmButton
              label="Delete ALL data"
              confirmLabel="Click again to wipe everything"
              onConfirm={deleteEverything}
              disabled={busy || dates.length === 0}
              className="btn-tactile btn-tactile-cream text-xs"
            />
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-2xl border-2 border-[#D64C4C] bg-[#FFF3F3] p-3 text-sm font-semibold text-[#a83535] flex justify-between gap-3"
          >
            <span>{error}</span>
            <button type="button" onClick={() => setError(null)} className="pill bg-[#FFFDF8]">
              Dismiss
            </button>
          </div>
        )}
      </div>

      {loadingDates && dates.length === 0 ? (
        <p className="text-sm font-semibold text-[#4A6B66] px-2">Loading days…</p>
      ) : dates.length === 0 ? (
        <div className="card-cream p-6 text-sm font-semibold text-[#4A6B66]">
          No screenshots stored yet. Press <strong>▶ Start Tracking</strong> to begin capturing.
        </div>
      ) : (
        /* Day-by-day timeline */
        <ol className="relative border-l-4 border-[#CFE3CF] ml-3 space-y-5">
          {dates.map((d) => {
            const isOpen = expanded.has(d.date);
            const shots = byDay[d.date] || [];
            const loading = loadingDays.has(d.date);
            const daySelected = selectedPerDay[d.date] || 0;
            const allSelected = shots.length > 0 && daySelected === shots.length;
            return (
              <li key={d.date} className="ml-5">
                <span className="absolute -left-[11px] mt-4 w-5 h-5 rounded-full bg-[#3E8A82] border-4 border-[#FFF7EA]" />
                <div className="card-cream p-4 space-y-4">
                  {/* Day header */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => toggleDay(d.date)}
                      className="flex items-center gap-2 text-left cursor-pointer"
                      aria-expanded={isOpen}
                    >
                      <span className="text-[#3E8A82] font-bold w-4">{isOpen ? "▾" : "▸"}</span>
                      <span className="text-lg font-bold text-[#2F4F4B]">{formatDay(d.date)}</span>
                      <span className="pill bg-[#E3F3F1] text-[#2A6A63] text-xs">
                        📸 {d.count} snapshot{d.count === 1 ? "" : "s"}
                      </span>
                      {daySelected > 0 && (
                        <span className="pill bg-[#FDE8E8] text-[#a83535] text-xs">
                          {daySelected} selected
                        </span>
                      )}
                    </button>
                    {isOpen && shots.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => toggleSelectDay(d.date)}
                          className="pill bg-[#FFFDF8] text-[#2F4F4B] cursor-pointer"
                        >
                          {allSelected ? "☑ Unselect day" : "☐ Select whole day"}
                        </button>
                        <ConfirmButton
                          label="🗑️ Delete this day"
                          confirmLabel={`Click again to delete ${d.date}`}
                          onConfirm={() => deleteDay(d.date)}
                          disabled={busy}
                          className="pill bg-[#FDE8E8] text-[#a83535] cursor-pointer"
                        />
                      </div>
                    )}
                  </div>

                  {/* Snapshots for this day */}
                  {isOpen &&
                    (loading && shots.length === 0 ? (
                      <p className="text-sm font-semibold text-[#4A6B66]">Loading screenshots…</p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        {shots.map((s) => {
                          const isSel = selected.has(s.id);
                          return (
                            <article
                              key={s.id}
                              className={`rounded-2xl bg-[#FFFDF8] overflow-hidden flex flex-col border-2 transition ${
                                isSel ? "border-[#D64C4C]" : "border-[#CFE3CF]"
                              }`}
                            >
                              <div className="relative">
                                {s.thumbnail ? (
                                  <button
                                    type="button"
                                    onClick={() => setPreview(s)}
                                    className="block w-full bg-[#2F4F4B] cursor-zoom-in"
                                    title="Click to enlarge"
                                  >
                                    <img
                                      src={s.thumbnail}
                                      alt={`Screenshot of ${s.app_or_site}`}
                                      className={`w-full aspect-video object-cover ${isSel ? "opacity-60" : ""}`}
                                      loading="lazy"
                                    />
                                  </button>
                                ) : (
                                  <div className="w-full aspect-video bg-[#E3F3F1] flex items-center justify-center text-xs font-bold text-[#4A6B66]">
                                    No preview saved
                                  </div>
                                )}
                                <label
                                  className="absolute top-2 left-2 flex items-center gap-1.5 rounded-lg bg-[#FFFDF8]/95 px-2 py-1 text-xs font-bold text-[#2F4F4B] cursor-pointer shadow"
                                  title="Select to delete"
                                >
                                  <input
                                    type="checkbox"
                                    checked={isSel}
                                    onChange={() => toggleSelect(s.id)}
                                    className="w-4 h-4 accent-[#D64C4C] cursor-pointer"
                                  />
                                  {isSel ? "Selected" : "Select"}
                                </label>
                                <span className="absolute top-2 right-2 pill bg-[#2F4F4B]/85 text-[#FFFDF8] text-[10px]">
                                  {formatTime(s.timestamp)}
                                </span>
                              </div>
                              <div className="p-3 space-y-1.5 flex-1">
                                <div className="flex flex-wrap gap-1">
                                  <span className={`pill text-[10px] ${STATUS_STYLE[s.completion_status]}`}>
                                    {STATUS_LABEL[s.completion_status] ?? s.completion_status}
                                  </span>
                                  {s.archived && (
                                    <span className="pill bg-[#D8CBB2] text-[#4A6B66] text-[10px]">
                                      Wrapped up
                                    </span>
                                  )}
                                </div>
                                <div className="text-sm font-bold text-[#2F4F4B] break-words">
                                  {s.app_or_site}
                                </div>
                                <p className="text-xs font-semibold text-[#4A6B66]">{s.activity_summary}</p>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    ))}
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {/* Enlarged preview */}
      {preview?.thumbnail && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setPreview(null)}
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
        >
          <div className="card-paper p-3 max-w-5xl w-full space-y-2" onClick={(e) => e.stopPropagation()}>
            <img src={preview.thumbnail} alt={`Screenshot of ${preview.app_or_site}`} className="w-full rounded-xl" />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-bold text-[#2F4F4B]">
                {preview.recorded_date} · {formatTime(preview.timestamp)} · {preview.app_or_site}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => toggleSelect(preview.id)}
                  className="pill bg-[#FDE8E8] text-[#a83535] cursor-pointer"
                >
                  {selected.has(preview.id) ? "☑ Selected for delete" : "☐ Select for delete"}
                </button>
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  className="pill bg-[#FFF7EA] text-[#2F4F4B] cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
