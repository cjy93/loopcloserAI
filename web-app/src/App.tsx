import React, { useEffect, useRef, useState } from "react";
import { EODAgendaData } from "./components/AgendaNotebook";
import ScreenshotHistory from "./components/ScreenshotHistory";

const EMPTY_AGENDA_DATA: EODAgendaData = {
  half_done_tasks: [],
  whatsapp_missed_and_todos: {
    missed_messages: [],
    knowledge_and_task_todos: [],
  },
  quick_skims_to_revisit: [],
  daily_accomplishments_summary: [],
};

type PageView = "landing" | "eod-summary" | "half-done" | "history";
type TrackId = "eod_summary" | "half_done";

const ALL_TRACKS: TrackId[] = ["eod_summary", "half_done"];

// Screen-monitoring capture: steer Chrome's picker to "Entire screen" and hide
// the LoopCloser tab itself, so Gemini sees whatever you're actually working on.
const SCREEN_CAPTURE_OPTIONS = {
  video: { displaySurface: "monitor", frameRate: 1 },
  audio: false,
  selfBrowserSurface: "exclude",
  surfaceSwitching: "include",
  monitorTypeSurfaces: "include",
} as DisplayMediaStreamOptions;

// Landing-page detection: check the screen every 10s. A page counts as "landed"
// only when it looks the same as 10s ago (i.e. you stayed on it); screens that
// are still changing (loading, redirects, clicking through) are skipped.
const CAPTURE_INTERVAL_MS = 10_000;
// Mean per-pixel grey difference (0-255) on a 64x36 thumbnail that counts as
// "a different page". Scrolling the same document stays well below this.
const PAGE_CHANGE_THRESHOLD = 14;
// While staying on the same page, re-capture at most this often to track
// reading/writing progress (half-way vs finished).
const SAME_PAGE_RECAPTURE_MS = 60_000;

interface ScreenFrame {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  signature: Uint8Array;
}

function frameDifference(a: Uint8Array | null, b: Uint8Array | null): number {
  if (!a || !b || a.length !== b.length) return 255;
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i]);
  return total / a.length;
}

function getDisplaySurface(stream: MediaStream): string {
  const track = stream.getVideoTracks()[0];
  const settings = track?.getSettings() as MediaTrackSettings & { displaySurface?: string };
  return settings?.displaySurface || "unknown";
}
const SELECTED_TRACKS_KEY = "loopcloser_selected_tracks_v1";

function loadInitialSelectedTracks(): TrackId[] {
  try {
    const raw = localStorage.getItem(SELECTED_TRACKS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const filtered = parsed.filter((t): t is TrackId => ALL_TRACKS.includes(t));
        if (filtered.length > 0) return filtered;
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return [...ALL_TRACKS];
}

function LoopCloserLogo() {
  return (
    <svg
      width="46"
      height="46"
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0 drop-shadow-[0_3px_0_#2A6A63]"
    >
      <rect width="48" height="48" rx="16" fill="#3E8A82" />
      <path
        d="M33.5 18.5C31.2 13.8 25.8 11.4 20.5 12.8C15.1 14.2 11.6 19.3 12.2 24.8C12.8 30.4 17.5 34.8 23.2 35C28.2 35.2 32.5 32.1 34.2 27.6"
        stroke="#FFF7EA"
        strokeWidth="4.2"
        strokeLinecap="round"
      />
      <path
        d="M28.5 19.5L34.8 20.2L35.4 13.8"
        stroke="#F2B84B"
        strokeWidth="3.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="23.5" cy="23.5" r="3.8" fill="#D64C4C" />
    </svg>
  );
}

export default function App() {
  const [activePage, setActivePage] = useState<PageView>("landing");
  const [agendaData, setAgendaData] = useState<EODAgendaData>(EMPTY_AGENDA_DATA);
  const [dataSource, setDataSource] = useState<"empty" | "live">("empty");
  const [isLoading, setIsLoading] = useState(false);
  const [isCapturingScreen, setIsCapturingScreen] = useState(false);
  const [snapshotCount, setSnapshotCount] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Manual / Voice Start & Stop Tracking state (never auto-starts; only stops on command or laptop shutdown)
  const [isTracking, setIsTracking] = useState<boolean>(false);
  const [trackingSource, setTrackingSource] = useState<string>("manual_stop");
  const [selectedTracks, setSelectedTracks] = useState<TrackId[]>(
    loadInitialSelectedTracks
  );

  // Voice Command State (Web Speech API)
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(false);
  const [lastVoiceText, setLastVoiceText] = useState<string>("");
  const voiceSupported =
    typeof window !== "undefined" &&
    Boolean(
      (window as unknown as Record<string, unknown>).SpeechRecognition ||
        (window as unknown as Record<string, unknown>).webkitSpeechRecognition
    );

  // Historical Date / Cluster / Collection selector state
  const [availableDates, setAvailableDates] = useState<
    { date: string; count: number }[]
  >([]);
  const [selectedDates, setSelectedDates] = useState<string[]>([]);
  const [customDateInput, setCustomDateInput] = useState<string>(
    new Date().toISOString().slice(0, 10)
  );

  // Live browser screen-capture refs (started on Start Tracking, stopped on Stop Tracking)
  const captureStreamRef = useRef<MediaStream | null>(null);
  const captureIntervalRef = useRef<number | null>(null);
  const trackingStartedAtRef = useRef<number>(Date.now());
  const prevTickSigRef = useRef<Uint8Array | null>(null);
  const lastSavedSigRef = useRef<Uint8Array | null>(null);
  const lastSavedAtRef = useRef<number>(0);
  const pageStableSinceRef = useRef<number>(Date.now());
  const tickBusyRef = useRef<boolean>(false);
  const [captureStatus, setCaptureStatus] = useState<string>("");

  // Gemini Memory & Personal Intelligence state
  const [memorySummary, setMemorySummary] = useState<{
    summary: string;
    personal_intelligence_insights: string[];
    updated_at?: string;
  } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(SELECTED_TRACKS_KEY, JSON.stringify(selectedTracks));
    } catch {
      // Ignore storage write errors
    }
  }, [selectedTracks]);

  useEffect(() => {
    fetch("/api/tracking/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.isTracking === "boolean") {
          // A fresh page has no live screen stream, so a persisted "tracking"
          // flag is stale — require pressing Start Tracking again to capture.
          setIsTracking(false);
          setTrackingSource(data.isTracking ? "manual_stop" : data.source || "manual_stop");
          if (Array.isArray(data.tracks) && data.tracks.length > 0) {
            const valid = data.tracks.filter((t: string): t is TrackId =>
              ALL_TRACKS.includes(t as TrackId)
            );
            if (valid.length > 0) setSelectedTracks(valid);
          }
        }
      })
      .catch(() => {});

    fetch("/api/logs/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.count === "number") {
          setSnapshotCount(data.count);
        }
      })
      .catch(() => {});

    fetch("/api/logs/dates")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.dates && Array.isArray(data.dates)) {
          setAvailableDates(data.dates);
        }
      })
      .catch(() => {});

    fetch("/api/memory")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data?.memories) && data.memories.length > 0) {
          setMemorySummary(data.memories[data.memories.length - 1]);
        }
      })
      .catch(() => {});
  }, []);

  function refreshSnapshotCounts() {
    fetch("/api/logs/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.count === "number") setSnapshotCount(data.count);
      })
      .catch(() => {});
    fetch("/api/logs/dates")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.dates && Array.isArray(data.dates)) {
          setAvailableDates(data.dates);
          const valid = new Set(data.dates.map((d: { date: string }) => d.date));
          setSelectedDates((prev) => prev.filter((d) => valid.has(d)));
        }
      })
      .catch(() => {});
  }

  async function grabFrame(stream: MediaStream): Promise<ScreenFrame> {
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    if (!video.videoWidth) {
      await new Promise((r) => setTimeout(r, 300));
    }
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not create canvas context.");
    ctx.drawImage(video, 0, 0, width, height);
    video.pause();
    video.srcObject = null;

    // Tiny greyscale fingerprint used to detect page changes
    const sigCanvas = document.createElement("canvas");
    sigCanvas.width = 64;
    sigCanvas.height = 36;
    const sigCtx = sigCanvas.getContext("2d", { willReadFrequently: true });
    if (!sigCtx) throw new Error("Could not create canvas context.");
    sigCtx.drawImage(canvas, 0, 0, 64, 36);
    const px = sigCtx.getImageData(0, 0, 64, 36).data;
    const signature = new Uint8Array(64 * 36);
    for (let k = 0; k < signature.length; k++) {
      signature[k] = Math.round(
        px[k * 4] * 0.299 + px[k * 4 + 1] * 0.587 + px[k * 4 + 2] * 0.114
      );
    }
    return { canvas, width, height, signature };
  }

  async function sendFrameForTriage(
    frame: ScreenFrame,
    stream: MediaStream,
    dwellSeconds: number
  ) {
    const { canvas, width, height } = frame;
    const safeImageBase64 = canvas.toDataURL("image/jpeg", 0.72);

    // Small preview stored in Firebase for the Screenshot History page
    const thumbWidth = Math.min(640, width);
    const thumbCanvas = document.createElement("canvas");
    thumbCanvas.width = thumbWidth;
    thumbCanvas.height = Math.round((height / width) * thumbWidth);
    thumbCanvas
      .getContext("2d")
      ?.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
    const thumbnailBase64 = thumbCanvas.toDataURL("image/jpeg", 0.6);
    const displaySurface = getDisplaySurface(stream);

    const res = await fetch("/api/triage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        safeImageBase64,
        thumbnailBase64,
        metadata: {
          timestamp: new Date().toISOString(),
          // Not the LoopCloser URL: this is a capture of the user's screen, so
          // Gemini must read the app/site from the pixels.
          active_url: `screen-capture://${displaySurface}`,
          capture_surface: displaySurface,
          tab_dwell_seconds: Math.max(1, Math.round(dwellSeconds)),
          scroll_speed: "normal",
        },
      }),
    });
    if (res.status === 503) {
      // Vertex AI busy: forget this page so the next 10s tick retries it
      lastSavedSigRef.current = null;
      lastSavedAtRef.current = 0;
      setCaptureStatus("Gemini (Vertex AI) busy, will retry this page");
      return;
    }
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `Triage failed (HTTP ${res.status})`);
    }
    const result = await res.json();
    if (result.skipped) {
      setCaptureStatus("Skipped a pass-through screen");
      return;
    }
    setCaptureStatus(`Landed: ${result.entry?.app_or_site ?? "page"} saved`);
    if (typeof result.totalLogged === "number") {
      setSnapshotCount(result.totalLogged);
    } else {
      setSnapshotCount((c) => c + 1);
    }
    fetch("/api/logs/dates")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.dates && Array.isArray(data.dates)) {
          setAvailableDates(data.dates);
        }
      })
      .catch(() => {});
  }

  /**
   * One 10-second tick. Saves a snapshot only for a page you've LANDED on:
   *  - screen still changing since last tick  -> transitional, skip
   *  - stable, and different from the last saved page -> new landing, save
   *  - stable on the same saved page -> re-save at most every 60s (progress)
   * `force` saves immediately (used right after Start Tracking).
   */
  async function captureTick(force = false) {
    const stream = captureStreamRef.current;
    if (!stream || tickBusyRef.current) return;
    tickBusyRef.current = true;
    try {
      const frame = await grabFrame(stream);
      const now = Date.now();
      const changedSinceLastTick =
        frameDifference(frame.signature, prevTickSigRef.current) > PAGE_CHANGE_THRESHOLD;
      prevTickSigRef.current = frame.signature;

      if (changedSinceLastTick) {
        pageStableSinceRef.current = now;
      }

      const samePageAsSaved =
        frameDifference(frame.signature, lastSavedSigRef.current) <= PAGE_CHANGE_THRESHOLD;
      if (!force && samePageAsSaved && now - lastSavedAtRef.current < SAME_PAGE_RECAPTURE_MS) {
        setCaptureStatus("Still on the same page");
        return;
      }

      // Dwell = time on this page + one interval
      const dwellSeconds =
        (now - pageStableSinceRef.current + (force ? 0 : CAPTURE_INTERVAL_MS)) / 1000;
      lastSavedSigRef.current = frame.signature;
      lastSavedAtRef.current = now;
      setIsCapturingScreen(true);
      await sendFrameForTriage(frame, stream, dwellSeconds);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Screen capture failed.");
    } finally {
      tickBusyRef.current = false;
      setIsCapturingScreen(false);
    }
  }

  function stopBrowserCaptureLoop() {
    setCaptureStatus("");
    if (captureIntervalRef.current !== null) {
      window.clearInterval(captureIntervalRef.current);
      captureIntervalRef.current = null;
    }
    if (captureStreamRef.current) {
      captureStreamRef.current.getTracks().forEach((t) => t.stop());
      captureStreamRef.current = null;
    }
  }

  async function handleStartTracking(
    source: "manual_start" | "voice_start" = "manual_start",
    tracksOverride?: TrackId[]
  ) {
    const tracksToTrack =
      tracksOverride && tracksOverride.length > 0
        ? tracksOverride
        : selectedTracks.length > 0
          ? selectedTracks
          : ALL_TRACKS;
    setErrorMessage(null);
    trackingStartedAtRef.current = Date.now();

    // Open the screen picker FIRST, while the click's user-gesture is still valid
    // (an awaited fetch beforehand can make Chrome reject getDisplayMedia).
    let stream: MediaStream | null = captureStreamRef.current;
    if (!stream) {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        setErrorMessage(
          "Screen capture API is not available in this browser. Use the Chrome Extension 'Snap' button instead."
        );
      } else {
        try {
          stream = await navigator.mediaDevices.getDisplayMedia(SCREEN_CAPTURE_OPTIONS);
          captureStreamRef.current = stream;
          const [videoTrack] = stream.getVideoTracks();
          if (videoTrack) {
            // User clicked Chrome's "Stop sharing" -> stop tracking too
            videoTrack.onended = () => {
              handleStopTracking("manual_stop");
            };
          }
          const surface = getDisplaySurface(stream);
          if (surface !== "monitor") {
            setErrorMessage(
              surface === "browser"
                ? "You shared a single browser tab, so only that tab will be monitored. Stop and pick \"Entire screen\" to monitor everything."
                : "You shared a single window, so only that window will be monitored. Stop and pick \"Entire screen\" to monitor everything."
            );
          }
        } catch (err) {
          if (err instanceof Error && err.name === "NotAllowedError") {
            setErrorMessage("Screen sharing was cancelled — tracking not started.");
            return;
          }
          setErrorMessage(
            err instanceof Error ? err.message : "Could not start screen capture."
          );
          return;
        }
      }
    }

    try {
      const res = await fetch("/api/tracking/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tracks: tracksToTrack, source }),
      });
      if (res.ok) {
        const data = await res.json();
        setIsTracking(true);
        setTrackingSource(data.source || source);
        if (Array.isArray(data.tracks)) setSelectedTracks(data.tracks);
      } else {
        setIsTracking(true);
        setTrackingSource(source);
      }
    } catch {
      setIsTracking(true);
      setTrackingSource(source);
    }

    if (stream) {
      // Snap immediately on Start Tracking, then check every 10s and only save
      // pages you've landed on (see captureTick).
      prevTickSigRef.current = null;
      lastSavedSigRef.current = null;
      lastSavedAtRef.current = 0;
      pageStableSinceRef.current = Date.now();
      await captureTick(true);
      if (captureIntervalRef.current === null) {
        captureIntervalRef.current = window.setInterval(() => {
          captureTick(false);
        }, CAPTURE_INTERVAL_MS);
      }
    }
  }

  async function handleStopTracking(
    source: "manual_stop" | "voice_stop" = "manual_stop"
  ) {
    stopBrowserCaptureLoop();
    try {
      const res = await fetch("/api/tracking/stop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source }),
      });
      if (res.ok) {
        const data = await res.json();
        setIsTracking(false);
        setTrackingSource(data.source || source);
      }
    } catch {
      setIsTracking(false);
      setTrackingSource(source);
    }
  }

  function toggleTrack(trackId: TrackId) {
    setSelectedTracks((prev) => {
      if (prev.includes(trackId)) {
        return prev.length > 1 ? prev.filter((t) => t !== trackId) : prev;
      }
      return [...prev, trackId];
    });
  }

  useEffect(() => {
    if (!voiceEnabled || !voiceSupported) return;
    const win = window as unknown as Record<string, unknown>;
    const SpeechRec = (win.SpeechRecognition || win.webkitSpeechRecognition) as
      | (new () => {
          continuous: boolean;
          interimResults: boolean;
          lang: string;
          onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
          onerror: (() => void) | null;
          onend: (() => void) | null;
          start: () => void;
          stop: () => void;
        })
      | undefined;

    if (!SpeechRec) return;

    const recognition = new SpeechRec();
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.lang = "en-US";

    let stoppedByUser = false;

    recognition.onresult = (event) => {
      const lastIdx = event.results.length - 1;
      const transcript = event.results[lastIdx]?.[0]?.transcript
        ?.toLowerCase()
        .trim();
      if (!transcript) return;
      setLastVoiceText(transcript);

      if (
        transcript.includes("loopcloser start tracking") ||
        transcript.includes("loop closer start tracking")
      ) {
        handleStartTracking("voice_start");
      } else if (
        transcript.includes("loopcloser stop tracking") ||
        transcript.includes("loop closer stop tracking")
      ) {
        handleStopTracking("voice_stop");
      } else if (
        transcript.includes("select all") ||
        transcript.includes("track all")
      ) {
        setSelectedTracks([...ALL_TRACKS]);
      } else if (
        transcript.includes("select summary") ||
        transcript.includes("end of day")
      ) {
        setSelectedTracks(["eod_summary"]);
      } else if (
        transcript.includes("select half") ||
        transcript.includes("half done") ||
        transcript.includes("half way")
      ) {
        setSelectedTracks(["half_done"]);
      }
    };

    recognition.onend = () => {
      if (!stoppedByUser) {
        try {
          recognition.start();
        } catch {
          // Ignore restart race
        }
      }
    };

    try {
      recognition.start();
    } catch {
      // Ignore start error
    }

    return () => {
      stoppedByUser = true;
      try {
        recognition.stop();
      } catch {
        // Ignore stop error
      }
    };
  }, [voiceEnabled, voiceSupported]);

  function toggleDateSelection(dateStr: string) {
    setSelectedDates((prev) =>
      prev.includes(dateStr) ? prev.filter((d) => d !== dateStr) : [...prev, dateStr]
    );
  }

  function handleSelectCluster(daysCount: number) {
    const cluster: string[] = [];
    const base = new Date();
    for (let i = 0; i < daysCount; i++) {
      const d = new Date(base);
      d.setDate(base.getDate() - i);
      cluster.push(d.toISOString().slice(0, 10));
    }
    setSelectedDates(cluster);
  }

  function handleAddCustomDate() {
    if (!customDateInput) return;
    setSelectedDates((prev) =>
      prev.includes(customDateInput) ? prev : [...prev, customDateInput]
    );
  }

  async function handleLiveSynthesize(datesOverride?: string[]) {
    const datesToUse = datesOverride ?? selectedDates;
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const response = await fetch("/api/synthesize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          datesToUse.length > 0 ? { dates: datesToUse } : {}
        ),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(
          body.error ||
            `Server returned ${response.status}. Make sure the backend is running and has logged snapshots.`
        );
      }
      const liveData = (await response.json()) as EODAgendaData & {
        memory_summary?: {
          summary: string;
          personal_intelligence_insights: string[];
        };
      };
      setAgendaData(liveData);
      if (liveData.memory_summary) {
        setMemorySummary({
          ...liveData.memory_summary,
          updated_at: new Date().toISOString(),
        });
      }
      setDataSource("live");
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Failed to synthesize live session."
      );
    } finally {
      setIsLoading(false);
    }
  }

  const eodCount =
    agendaData.daily_accomplishments_summary.length +
    agendaData.whatsapp_missed_and_todos.knowledge_and_task_todos.length;

  const halfDoneCount =
    agendaData.half_done_tasks.length +
    agendaData.quick_skims_to_revisit.length +
    agendaData.whatsapp_missed_and_todos.missed_messages.length;

  return (
    <div className="min-h-screen py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Top Control Bar */}
        <nav className="card-cream p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <button
            type="button"
            onClick={() => setActivePage("landing")}
            title="Back to LoopCloser Home"
            className="flex items-center gap-3.5 text-left group cursor-pointer focus:outline-none transition-transform duration-150 hover:-translate-y-0.5 active:scale-95"
          >
            <LoopCloserLogo />
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-2xl font-bold text-[#2F4F4B] leading-none group-hover:text-[#3E8A82] transition-colors">
                  LoopCloser
                  <span className="font-script text-[#D64C4C] text-2xl ml-1.5">
                    AI
                  </span>
                </h1>
                <span
                  className={`pill ${
                    dataSource === "live"
                      ? "bg-[#6FA66A] text-[#FFFDF8]"
                      : "bg-[#E3F3F1] text-[#2A6A63]"
                  }`}
                >
                  {dataSource === "live" ? "Live Gemini 4" : "Ready"}
                </span>
                <span className="pill bg-[#FFFDF8] text-[#2F4F4B]">
                  📸 {snapshotCount} snapshot{snapshotCount === 1 ? "" : "s"}
                </span>
              </div>
              <p className="text-xs font-bold text-[#4A6B66] mt-1">
                {activePage === "landing"
                  ? "Choose a space to close your open loops"
                  : "Click logo anytime to bounce back home"}
              </p>
            </div>
          </button>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => handleStartTracking("manual_start")}
              disabled={isTracking}
              title="Start tracking on your command (never auto-starts)"
              className={`btn-tactile text-xs ${
                isTracking
                  ? "bg-[#6FA66A] text-[#FFFDF8] shadow-[0_4px_0_#4f7e4b] cursor-default"
                  : "btn-tactile-teal"
              }`}
            >
              {isTracking
                ? isCapturingScreen
                  ? "⏳ Capturing..."
                  : `● Tracking (${selectedTracks.length}/2)`
                : `▶ Start Tracking (${selectedTracks.length}/2)`}
            </button>

            <button
              type="button"
              onClick={() => handleStopTracking("manual_stop")}
              disabled={!isTracking}
              title="Stop tracking (only auto-stops on laptop shutdown)"
              className={`btn-tactile text-xs ${
                !isTracking
                  ? "bg-[#D8CBB2] text-[#4A6B66] shadow-[0_4px_0_#b5a78e] cursor-default"
                  : "btn-tactile-cream"
              }`}
            >
              {!isTracking ? "■ Stopped" : "⏹ Stop Tracking"}
            </button>

            <button
              type="button"
              onClick={() => setVoiceEnabled((v) => !v)}
              disabled={!voiceSupported}
              title={
                voiceSupported
                  ? "Toggle voice command recognition"
                  : "Web Speech API not supported in this browser"
              }
              className={`btn-tactile text-xs ${
                voiceEnabled ? "btn-tactile-red" : "btn-tactile-cream"
              }`}
            >
              {voiceEnabled ? "🎙️ Voice On" : "🎙️ Voice Off"}
            </button>

            <button
              type="button"
              onClick={() => setActivePage("history")}
              title="Preview screenshots by day and delete old data"
              className="btn-tactile btn-tactile-gold text-xs"
            >
              🗂️ History
            </button>

            <button
              type="button"
              onClick={() => handleLiveSynthesize()}
              disabled={isLoading}
              className="btn-tactile btn-tactile-red text-sm"
            >
              {isLoading
                ? "⏳ Synthesizing..."
                : selectedDates.length > 0
                  ? `✨ Analyze ${selectedDates.length} Date${selectedDates.length === 1 ? "" : "s"} (Live)`
                  : "✨ Wrap Up & Analyze (Live)"}
            </button>
          </div>
        </nav>

        {/* Historical Date / Cluster / Collection Bar */}
        <section className="card-paper p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-extrabold uppercase tracking-wide text-[#2A6A63]">
                📆 Track Back Missed Dates (Single, Cluster, or Any Collection):
              </span>
              <span className="pill bg-[#E3F3F1] text-[#2A6A63] text-xs">
                {isTracking
                  ? `Tracking active (${trackingSource.replace("_", " ")})`
                  : `Tracking stopped (${trackingSource.replace("_", " ")})`}
              </span>
              {isTracking && captureStatus && (
                <span className="pill bg-[#FFF7EA] text-[#2F4F4B] text-xs">
                  👁️ {captureStatus}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleSelectCluster(1)}
                className="pill bg-[#FFF7EA] text-[#2F4F4B] cursor-pointer hover:bg-[#F2B84B]/30"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => handleSelectCluster(3)}
                className="pill bg-[#FFF7EA] text-[#2F4F4B] cursor-pointer hover:bg-[#F2B84B]/30"
              >
                Last 3 Days
              </button>
              <button
                type="button"
                onClick={() => handleSelectCluster(7)}
                className="pill bg-[#FFF7EA] text-[#2F4F4B] cursor-pointer hover:bg-[#F2B84B]/30"
              >
                Last 7 Days
              </button>
              {selectedDates.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedDates([])}
                  className="pill bg-[#FDE8E8] text-[#a83535] cursor-pointer"
                >
                  Clear Dates
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={customDateInput}
              onChange={(e) => setCustomDateInput(e.target.value)}
              className="rounded-xl border-2 border-[#CFE3CF] bg-[#FFFDF8] px-2.5 py-1 text-xs font-bold text-[#2F4F4B]"
            />
            <button
              type="button"
              onClick={handleAddCustomDate}
              className="pill bg-[#3E8A82] text-[#FFFDF8] cursor-pointer"
            >
              + Add Date
            </button>

            {availableDates.map((d) => {
              const active = selectedDates.includes(d.date);
              return (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => toggleDateSelection(d.date)}
                  className={`pill cursor-pointer transition ${
                    active
                      ? "bg-[#D64C4C] text-[#FFF7EA]"
                      : "bg-[#FFF7EA] text-[#2F4F4B]"
                  }`}
                >
                  {d.date} ({d.count})
                </button>
              );
            })}

            {selectedDates
              .filter((d) => !availableDates.some((a) => a.date === d))
              .map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => toggleDateSelection(d)}
                  className="pill bg-[#D64C4C] text-[#FFF7EA] cursor-pointer"
                >
                  {d} ×
                </button>
              ))}
          </div>
        </section>

        {/* Clean Error Banner */}
        {errorMessage && (
          <div
            role="alert"
            className="card-paper p-4 border-[#D64C4C] bg-[#FFF3F3] flex items-start justify-between gap-4"
          >
            <div className="text-sm font-semibold text-[#a83535]">
              <strong className="font-display">Live Synthesis Notice: </strong>
              {errorMessage}
            </div>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="pill bg-[#FFFDF8] text-[#a83535] hover:bg-[#FDE8E8]"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* LANDING PAGE: 2 Selection Cards */}
        {activePage === "landing" && (
          <main className="space-y-8 pt-2">
            <header className="text-center space-y-2.5 max-w-2xl mx-auto">
              <span className="pill bg-[#FFF7EA] text-[#2A6A63]">
                Powered by Gemini 4 (Hydrogen &amp; Neon)
              </span>
              <h2 className="text-4xl sm:text-5xl font-bold text-[#2F4F4B] leading-tight">
                What would you like to{" "}
                <span className="font-script text-[#D64C4C]">wrap up?</span>
              </h2>
              <p className="text-sm sm:text-base font-semibold text-[#4A6B66]">
                Select the tracks you want to follow today, start tracking on
                your command, and review your wrapped-up day anytime.
              </p>
            </header>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Card 1: End of Day Summary */}
              <div
                className={`card-paper p-6 text-left flex flex-col justify-between gap-5 transition-transform duration-150 hover:-translate-y-1 border-2 ${
                  selectedTracks.includes("eod_summary")
                    ? "border-[#3E8A82]"
                    : "border-transparent opacity-85"
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="w-12 h-12 rounded-2xl bg-[#E3F3F1] text-2xl flex items-center justify-center shadow-[0_3px_0_rgba(47,79,75,0.12)]">
                      ✅
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="pill bg-[#6FA66A] text-[#FFFDF8]">
                        {eodCount} items
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleTrack("eod_summary")}
                        aria-label="Select End of Day Summary track"
                        className={`pill cursor-pointer transition ${
                          selectedTracks.includes("eod_summary")
                            ? "bg-[#3E8A82] text-[#FFFDF8]"
                            : "bg-[#FFF7EA] text-[#4A6B66]"
                        }`}
                      >
                        {selectedTracks.includes("eod_summary")
                          ? "☑ Track"
                          : "☐ Select"}
                      </button>
                    </div>
                  </div>
                  <h3 className="text-2xl font-bold text-[#2F4F4B]">
                    End of Day Summary
                  </h3>
                  <p className="text-sm font-semibold text-[#4A6B66] leading-relaxed">
                    Everything you completed today—full reads (&gt;120s),
                    finished tasks, extracted WhatsApp knowledge to-dos, and
                    Gemini Memory Summary.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActivePage("eod-summary")}
                  className="btn-tactile btn-tactile-teal text-sm text-center w-full"
                >
                  Open Summary →
                </button>
              </div>

              {/* Card 2: Done Half-Way + Skimmed Too Fast */}
              <div
                className={`card-paper p-6 text-left flex flex-col justify-between gap-5 transition-transform duration-150 hover:-translate-y-1 border-2 ${
                  selectedTracks.includes("half_done")
                    ? "border-[#F2B84B]"
                    : "border-transparent opacity-85"
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="w-12 h-12 rounded-2xl bg-[#FFF3D6] text-2xl flex items-center justify-center shadow-[0_3px_0_rgba(47,79,75,0.12)]">
                      ⏳
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="pill bg-[#F2B84B] text-[#5A3A00]">
                        {halfDoneCount} open
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleTrack("half_done")}
                        aria-label="Select Done Half-Way track"
                        className={`pill cursor-pointer transition ${
                          selectedTracks.includes("half_done")
                            ? "bg-[#3E8A82] text-[#FFFDF8]"
                            : "bg-[#FFF7EA] text-[#4A6B66]"
                        }`}
                      >
                        {selectedTracks.includes("half_done")
                          ? "☑ Track"
                          : "☐ Select"}
                      </button>
                    </div>
                  </div>
                  <h3 className="text-2xl font-bold text-[#2F4F4B]">
                    Done Half-Way
                  </h3>
                  <p className="text-sm font-semibold text-[#4A6B66] leading-relaxed">
                    Unfinished drafts, missed fast-scrolled WhatsApp messages,
                    plus links you skimmed too fast (&lt;25s dwell).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActivePage("half-done")}
                  className="btn-tactile btn-tactile-gold text-sm text-center w-full"
                >
                  Recover Open Loops →
                </button>
              </div>
            </div>

            {/* Daily Track Launcher & Voice Command Instructions */}
            <section className="card-cream p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-lg font-bold text-[#2F4F4B]">
                    🎯 Daily Track Selection &amp; Voice Control
                  </h3>
                  <p className="text-xs sm:text-sm font-semibold text-[#4A6B66]">
                    Use the <strong>☑ Track</strong> icon on either card above
                    to track both or just 1, then press{" "}
                    <strong>Start Tracking</strong> (or use voice).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleStartTracking("manual_start")}
                    className="btn-tactile btn-tactile-teal text-xs"
                  >
                    ▶ Start Tracking ({selectedTracks.length}/2)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStopTracking("manual_stop")}
                    className="btn-tactile btn-tactile-cream text-xs"
                  >
                    ⏹ Stop Tracking
                  </button>
                </div>
              </div>

              <div className="rounded-2xl bg-[#FFFDF8] border border-[#CFE3CF] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="text-xs font-extrabold uppercase tracking-wide text-[#2A6A63]">
                    🎙️ Voice Commands You Can Say (click &ldquo;🎙️ Voice Off&rdquo; in top bar to enable mic):
                  </div>
                  <div className="flex flex-wrap gap-2 text-xs font-bold text-[#2F4F4B]">
                    <span className="pill bg-[#E3F3F1] text-[#2A6A63]">
                      &ldquo;loopcloser start tracking&rdquo;
                    </span>
                    <span className="pill bg-[#FDE8E8] text-[#a83535]">
                      &ldquo;loopcloser stop tracking&rdquo;
                    </span>
                    <span className="pill bg-[#FFF7EA] text-[#2F4F4B]">
                      &ldquo;loopcloser select all&rdquo;
                    </span>
                    <span className="pill bg-[#FFF7EA] text-[#2F4F4B]">
                      &ldquo;loopcloser select summary&rdquo;
                    </span>
                    <span className="pill bg-[#FFF7EA] text-[#2F4F4B]">
                      &ldquo;loopcloser select half done&rdquo;
                    </span>
                  </div>
                </div>
                {lastVoiceText && (
                  <span className="pill bg-[#6FA66A] text-[#FFFDF8] shrink-0">
                    Heard: &ldquo;{lastVoiceText}&rdquo;
                  </span>
                )}
              </div>
            </section>
          </main>
        )}

        {/* Sub-page navigation bar */}
        {activePage !== "landing" && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setActivePage("landing")}
              className="btn-tactile btn-tactile-cream text-sm"
            >
              ← Back to Home
            </button>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setActivePage("eod-summary")}
                className={`pill cursor-pointer transition ${
                  activePage === "eod-summary"
                    ? "bg-[#3E8A82] text-[#FFFDF8]"
                    : "bg-[#FFF7EA] text-[#2F4F4B]"
                }`}
              >
                ✅ EOD Summary
              </button>
              <button
                type="button"
                onClick={() => setActivePage("half-done")}
                className={`pill cursor-pointer transition ${
                  activePage === "half-done"
                    ? "bg-[#F2B84B] text-[#5A3A00]"
                    : "bg-[#FFF7EA] text-[#2F4F4B]"
                }`}
              >
                ⏳ Half-Way &amp; Skims
              </button>
              <button
                type="button"
                onClick={() => setActivePage("history")}
                className={`pill cursor-pointer transition ${
                  activePage === "history"
                    ? "bg-[#2F4F4B] text-[#FFFDF8]"
                    : "bg-[#FFF7EA] text-[#2F4F4B]"
                }`}
              >
                🗂️ Screenshot History
              </button>
            </div>
          </div>
        )}

        {/* PAGE 3: SCREENSHOT HISTORY (preview by day + delete) */}
        {activePage === "history" && (
          <ScreenshotHistory onDataChanged={refreshSnapshotCounts} />
        )}

        {/* PAGE 1: END OF DAY SUMMARY */}
        {activePage === "eod-summary" && (
          <section className="space-y-6">
            <div className="card-paper p-6 space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <span className="pill bg-[#E3F3F1] text-[#2A6A63] mb-1.5">
                    Full Reads (&gt;120s) &amp; Resolved Work
                  </span>
                  <h2 className="text-2xl font-bold text-[#2F4F4B]">
                    ✅ End of Day Accomplishments
                  </h2>
                </div>
                <span className="pill bg-[#6FA66A] text-[#FFFDF8]">
                  {agendaData.daily_accomplishments_summary.length} completed
                </span>
              </div>

              {agendaData.daily_accomplishments_summary.length === 0 ? (
                <p className="text-sm font-semibold text-[#4A6B66] bg-[#FFF7EA] p-4 rounded-xl">
                  No completed items logged yet.
                </p>
              ) : (
                <ul className="grid sm:grid-cols-2 gap-3">
                  {agendaData.daily_accomplishments_summary.map((done, i) => (
                    <li
                      key={i}
                      className="p-3.5 rounded-xl bg-[#EEF6EE] border border-[#CFE3CF] text-sm font-semibold text-[#2F4F4B] flex items-start gap-2.5"
                    >
                      <span className="text-[#3E8A82] font-bold">✓</span>
                      <span>{done}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="card-paper p-6 space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <span className="pill bg-[#E3F3F1] text-[#2A6A63] mb-1.5">
                    Actionable Insights
                  </span>
                  <h3 className="text-xl font-bold text-[#2F4F4B]">
                    📝 Extracted Knowledge &amp; Task To-Dos
                  </h3>
                </div>
                <span className="pill bg-[#3E8A82] text-[#FFFDF8]">
                  {agendaData.whatsapp_missed_and_todos.knowledge_and_task_todos.length}{" "}
                  to-dos
                </span>
              </div>

              {agendaData.whatsapp_missed_and_todos.knowledge_and_task_todos
                .length === 0 ? (
                <p className="text-sm font-semibold text-[#4A6B66] bg-[#FFF7EA] p-4 rounded-xl">
                  No knowledge to-dos extracted in this session.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {agendaData.whatsapp_missed_and_todos.knowledge_and_task_todos.map(
                    (todo, i) => (
                      <li
                        key={i}
                        className="p-3.5 rounded-xl bg-[#FFF7EA] border border-[#E7DCC4] text-sm font-semibold text-[#2F4F4B]"
                      >
                        • {todo}
                      </li>
                    )
                  )}
                </ul>
              )}
            </div>

            <div className="card-paper p-6 space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <span className="pill bg-[#FFF3D6] text-[#5A3A00] mb-1.5">
                    Gemini Memory &amp; Personal Intelligence
                  </span>
                  <h3 className="text-xl font-bold text-[#2F4F4B]">
                    🧠 Memory Summary
                  </h3>
                </div>
              </div>

              {!memorySummary ||
              (!memorySummary.summary &&
                memorySummary.personal_intelligence_insights.length === 0) ? (
                <p className="text-sm font-semibold text-[#4A6B66] bg-[#FFF7EA] p-4 rounded-xl">
                  No Memory Summary yet. Run &ldquo;Wrap Up &amp; Analyze (Live)&rdquo; to build cross-session Personal Intelligence.
                </p>
              ) : (
                <div className="space-y-3">
                  {memorySummary.summary && (
                    <p className="p-3.5 rounded-xl bg-[#FFF7EA] border border-[#E7DCC4] text-sm font-semibold text-[#2F4F4B]">
                      {memorySummary.summary}
                    </p>
                  )}
                  {memorySummary.personal_intelligence_insights.length > 0 && (
                    <ul className="space-y-2">
                      {memorySummary.personal_intelligence_insights.map(
                        (insight, i) => (
                          <li
                            key={i}
                            className="p-3 rounded-xl bg-[#EEF6EE] border border-[#CFE3CF] text-sm font-semibold text-[#2F4F4B]"
                          >
                            ✦ {insight}
                          </li>
                        )
                      )}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </section>
        )}

        {/* PAGE 2: DONE HALF-WAY + SKIMMED TOO FAST */}
        {activePage === "half-done" && (
          <section className="grid md:grid-cols-2 gap-6">
            {/* Half-Done Tasks */}
            <div className="card-paper p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xl font-bold text-[#2F4F4B]">
                  ⏳ Left Half-Way
                </h2>
                <span className="pill bg-[#FFF3D6] text-[#8A5A00]">
                  {agendaData.half_done_tasks.length} tasks
                </span>
              </div>
              {agendaData.half_done_tasks.length === 0 ? (
                <p className="text-sm font-semibold text-[#4A6B66] bg-[#FFF7EA] p-4 rounded-xl">
                  No half-done tasks!
                </p>
              ) : (
                <ul className="space-y-2.5 text-sm">
                  {agendaData.half_done_tasks.map((item, i) => (
                    <li
                      key={i}
                      className="p-3.5 rounded-xl bg-[#FFF8E6] border border-[#F2B84B]/50 flex flex-col gap-1.5"
                    >
                      <span className="font-bold text-[#2F4F4B]">
                        {item.task}
                      </span>
                      <div className="flex items-center justify-between text-xs font-bold text-[#4A6B66]">
                        <span className="pill bg-[#FFFDF8] text-[#2A6A63] py-0.5 px-2.5">
                          {item.app}
                        </span>
                        <span>Last seen: {item.last_seen}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Skimmed Too Fast (<25s Dwell) */}
            <div className="card-paper p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xl font-bold text-[#2F4F4B]">
                  ⚡ Skimmed Too Fast (&lt;25s)
                </h2>
                <span className="pill bg-[#E3EEF7] text-[#245A73]">
                  {agendaData.quick_skims_to_revisit.length} links
                </span>
              </div>
              {agendaData.quick_skims_to_revisit.length === 0 ? (
                <p className="text-sm font-semibold text-[#4A6B66] bg-[#FFF7EA] p-4 rounded-xl">
                  No quick skims flagged.
                </p>
              ) : (
                <ul className="space-y-2.5 text-sm">
                  {agendaData.quick_skims_to_revisit.map((link, i) => (
                    <li
                      key={i}
                      className="p-3.5 rounded-xl bg-[#EFF6FA] border border-[#C6DFEE] flex items-center justify-between gap-3"
                    >
                      <a
                        href={link.url}
                        target="_blank"
                        rel="noreferrer"
                        className="font-bold text-[#2A6A63] underline decoration-[#3E8A82]/60 hover:text-[#D64C4C]"
                      >
                        {link.title}
                      </a>
                      <span className="pill bg-[#FFFDF8] text-[#245A73] shrink-0">
                        {link.dwell_seconds}s dwell
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* WhatsApp Fast-Scrolled Missed Messages */}
            <div className="card-paper p-6 space-y-4 md:col-span-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xl font-bold text-[#2F4F4B]">
                  💬 WhatsApp Fast-Scroll Missed Messages
                </h2>
                <span className="pill bg-[#E3F3F1] text-[#2A6A63]">
                  {agendaData.whatsapp_missed_and_todos.missed_messages.length}{" "}
                  missed
                </span>
              </div>
              {agendaData.whatsapp_missed_and_todos.missed_messages.length ===
              0 ? (
                <p className="text-sm font-semibold text-[#4A6B66] bg-[#FFF7EA] p-4 rounded-xl">
                  No fast-scrolled WhatsApp messages missed.
                </p>
              ) : (
                <ul className="grid sm:grid-cols-2 gap-3 text-sm">
                  {agendaData.whatsapp_missed_and_todos.missed_messages.map(
                    (m, i) => (
                      <li
                        key={i}
                        className="p-3.5 rounded-xl bg-[#EBF6F4] border border-[#BDE0DA]"
                      >
                        <strong className="text-[#2A6A63]">{m.sender}:</strong>{" "}
                        <span className="text-[#2F4F4B] font-semibold">
                          {m.snippet}
                        </span>
                      </li>
                    )
                  )}
                </ul>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
