import { useState } from "react";
import { ClipboardPaste, Scissors } from "lucide-react";
import { useDownloadStore } from "../stores/downloadStore";
import { ModeToggle } from "./ModeToggle";
import { FormatQualitySelects } from "./FormatQualitySelects";
import { YOUTUBE_REGEX, extractVideoId } from "../lib/urlRegex";
import { checkTrim } from "../lib/timestamp";

const audioFormats = [
  { value: "mp3", label: "MP3" },
  { value: "opus", label: "Opus" },
  { value: "m4a", label: "M4A (AAC)" },
  { value: "wav", label: "WAV" },
];

const videoFormats = [
  { value: "mp4", label: "MP4" },
  { value: "webm", label: "WebM" },
  { value: "mkv", label: "MKV" },
];

const audioQualities = [
  { value: "maximum", label: "Maximum (best available)" },
  { value: "high", label: "High (192k)" },
  { value: "medium", label: "Medium (128k)" },
  { value: "low", label: "Low (96k)" },
];

const videoQualities = [
  { value: "best", label: "Best available" },
  { value: "2160p", label: "4K (2160p)" },
  { value: "1080p", label: "1080p Full HD" },
  { value: "720p", label: "720p HD" },
  { value: "480p", label: "480p" },
  { value: "360p", label: "360p" },
];

export function UrlInput() {
  const [url, setUrl] = useState("");
  const [adding, setAdding] = useState(false);
  const [trimOpen, setTrimOpen] = useState(false);
  const [trimStart, setTrimStart] = useState("");
  const [trimEnd, setTrimEnd] = useState("");
  const addToast = useDownloadStore((state) => state.addToast);
  // F-11: the probe REST ack returns instantly while the real result arrives
  // over WS seconds later — a local boolean stopped the spinner at the ack.
  // Bind it to the store flag that tracks the actual probe lifecycle instead.
  const probing = useDownloadStore((state) => state.probeInFlight);
  const probeInfo = useDownloadStore((state) => state.probeInfo);
  const probeError = useDownloadStore((state) => state.probeError);
  const statusMessage = useDownloadStore((state) => state.statusMessage);
  const selectedMode = useDownloadStore((state) => state.selectedMode);
  const selectedFormat = useDownloadStore((state) => state.selectedFormat);
  const selectedQuality = useDownloadStore((state) => state.selectedQuality);
  const setSelectedMode = useDownloadStore((state) => state.setSelectedMode);
  const setSelectedFormat = useDownloadStore((state) => state.setSelectedFormat);
  const setSelectedQuality = useDownloadStore((state) => state.setSelectedQuality);
  const probeUrl = useDownloadStore((state) => state.probeUrl);
  const enqueueDownload = useDownloadStore((state) => state.enqueueDownload);
  const setProbeInfo = useDownloadStore((state) => state.setProbeInfo);

  const isValid = YOUTUBE_REGEX.test(url.trim());
  const isAudio = selectedMode === "audio";
  const formats = isAudio ? audioFormats : videoFormats;
  const qualities = isAudio ? audioQualities : videoQualities;
  const probeMatchesUrl =
    probeInfo != null &&
    extractVideoId(probeInfo.url) !== null &&
    extractVideoId(probeInfo.url) === extractVideoId(url.trim());
  const trimCheck = checkTrim(
    trimStart,
    trimEnd,
    probeMatchesUrl ? probeInfo?.duration : undefined,
  );
  const trimError = trimCheck.kind === "error" ? trimCheck.message : null;
  const looksLikePlaylist = /[?&]list=|\/playlist\?/i.test(url);

  const handlePaste = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) setUrl(text);
      else addToast("Clipboard is empty.", "info");
    } catch {
      addToast("Could not read the clipboard — paste with Ctrl+V instead.", "warning");
    }
  };

  const handleProbe = async () => {
    if (!isValid || probing) return;
    await probeUrl(url.trim());
  };

  const handleAdd = async () => {
    if (!isValid || adding || trimCheck.kind === "error") return;
    // Only attach probe metadata when it belongs to the URL being added.
    // If the user probed URL A and then edited the input to URL B, attaching
    // A's title/thumbnail/uploader to B would corrupt the download's metadata
    // (wrong title in the queue, wrong cover art, wrong history record).
    // P1-11: compare extracted VIDEO IDS, not raw URL strings — yt-dlp
    // canonicalizes webpage_url to www.youtube.com/watch?v=…, so a pasted
    // youtu.be short link never string-equals the probe URL and its
    // metadata was silently dropped. `isValid` guarantees a non-null id for
    // the input; probeInfo.url may be empty (→ null ≠ id → no metadata).
    const meta = probeInfo &&
        extractVideoId(probeInfo.url) === extractVideoId(url.trim()) &&
        extractVideoId(url.trim()) !== null
      ? {
          title: probeInfo.title,
          uploader: probeInfo.uploader,
          description: probeInfo.description,
          thumbnail: probeInfo.thumbnail,
          duration: probeInfo.duration,
          webpage_url: probeInfo.url,
        }
      : undefined;
    setAdding(true);
    try {
      await enqueueDownload(
        url.trim(),
        selectedFormat,
        selectedQuality,
        selectedMode,
        meta,
        trimCheck.kind === "ok" ? trimCheck.window : undefined,
      );
      setUrl("");
      setTrimStart("");
      setTrimEnd("");
      setTrimOpen(false);
      setProbeInfo(null);
    } finally {
      setAdding(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      if (e.ctrlKey || e.metaKey) {
        handleAdd();
      } else {
        handleProbe();
      }
    }
  };

  return (
    <section className="card overflow-hidden">
      <div className="p-5">
        <label htmlFor="url-input" className="sr-only">YouTube URL</label>
        <div className="flex flex-wrap items-center gap-3">
          <div
            className={`flex w-full min-w-0 items-center gap-3 rounded-2xl border bg-bg px-4 py-3 transition-all duration-200 sm:w-auto sm:flex-1 ${
              isValid
                ? "border-accent-video/30 shadow-[0_0_20px_rgba(0,184,212,0.04)]"
                : "border-border"
              }
              ${url
                ? (isAudio
                    ? "focus-within:border-accent-audio/40 focus-within:shadow-[0_0_0_4px_rgba(245,158,11,0.04)]"
                    : "focus-within:border-accent-video/40 focus-within:shadow-[0_0_0_4px_rgba(0,184,212,0.04)]")
                : "focus-within:border-accent-video/30 focus-within:shadow-[0_0_0_4px_rgba(0,184,212,0.04)]"
              }`}
          >
            <svg className="h-4 w-4 shrink-0 text-text-muted" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
            </svg>
            <input
              id="url-input"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Paste YouTube URL..."
              aria-invalid={!isValid && url.length > 0}
              aria-describedby={url && !isValid ? "url-status url-hint" : "url-status"}
              className="min-w-0 flex-1 bg-transparent text-sm text-text outline-none placeholder:text-text-muted"
            />
            {!url && (
              <button
                type="button"
                aria-label="Paste from clipboard"
                title="Paste from clipboard"
                onClick={() => void handlePaste()}
                className="flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-text-muted hover:bg-raised hover:text-text-secondary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-video/60"
              >
                <ClipboardPaste className="h-3.5 w-3.5" aria-hidden="true" />
                Paste
              </button>
            )}
            {url && (
              <button
                type="button"
                aria-label="Clear URL"
                onClick={() => setUrl("")}
                className="flex h-5 w-5 items-center justify-center rounded-full text-text-muted hover:bg-raised hover:text-text-secondary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-video/60"
              >
                <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={!isValid}
            onClick={handleProbe}
            aria-busy={probing}
            className="btn btn-ghost shrink-0"
          >
            {probing ? (
              <svg className="h-3.5 w-3.5 animate-spin" fill="none" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" className="opacity-25" />
                <path fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z" className="opacity-75" />
              </svg>
            ) : (
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
            )}
            {probing ? "Probing..." : "Probe"}
          </button>

          <button
            type="button"
            disabled={!isValid || adding || trimCheck.kind === "error"}
            onClick={handleAdd}
            aria-busy={adding}
            className={`btn shrink-0 ${isAudio ? "btn-audio" : "btn-video"} ${adding ? "opacity-60" : ""}`}
            title={probeInfo ? "Add to queue with selected format" : "Quick-add (no probe metadata)"}
          >
            {adding ? (
              <svg className="h-3.5 w-3.5 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                <circle className="opacity-25" cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" />
                <path fill="currentColor" d="M12 12a8 8 0 018-8v3a5 5 0 00-5 5H12z" className="opacity-75" />
              </svg>
            ) : (
              <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
              </svg>
            )}
            {adding ? "Adding..." : "Add"}
          </button>
        </div>

        {url.trim() && !isValid && (
          <p id="url-hint" className="mt-2 text-xs text-warning">
            {looksLikePlaylist
              ? "Playlist links aren't supported yet — paste a single video link."
              : "That doesn't look like a YouTube video link (watch, shorts, live or youtu.be)."}
          </p>
        )}

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <ModeToggle selectedMode={selectedMode} onModeChange={setSelectedMode} />
          <FormatQualitySelects
            formats={formats}
            qualities={qualities}
            selectedFormat={selectedFormat}
            selectedQuality={selectedQuality}
            onFormatChange={setSelectedFormat}
            onQualityChange={setSelectedQuality}
          />
        </div>

        <div className="mt-3">
          <button
            type="button"
            aria-expanded={trimOpen}
            aria-controls="trim-fields"
            onClick={() => setTrimOpen((o) => !o)}
            className="flex items-center gap-1.5 text-xs font-medium text-text-muted transition hover:text-text-secondary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-video/60"
          >
            <Scissors className="h-3.5 w-3.5" aria-hidden="true" />
            {trimOpen ? "Hide clip trim" : "Trim to a clip (optional)"}
            {!trimOpen && trimCheck.kind === "ok" && (
              <span className="tag tag-video ml-1">trim on</span>
            )}
          </button>
          {trimOpen && (
            <div id="trim-fields" className="mt-2 flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1">
                <span className="eyebrow">Start</span>
                <input
                  value={trimStart}
                  onChange={(e) => setTrimStart(e.target.value)}
                  placeholder="0:00"
                  inputMode="numeric"
                  aria-invalid={trimError !== null}
                  aria-describedby="trim-help"
                  className="input w-28 tabular-nums"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="eyebrow">End</span>
                <input
                  value={trimEnd}
                  onChange={(e) => setTrimEnd(e.target.value)}
                  placeholder="1:30"
                  inputMode="numeric"
                  aria-invalid={trimError !== null}
                  aria-describedby="trim-help"
                  className="input w-28 tabular-nums"
                />
              </label>
              <p
                id="trim-help"
                role={trimError ? "alert" : undefined}
                className={`pb-2 text-xs ${trimError ? "text-error" : "text-text-muted"}`}
              >
                {trimError ?? "Seconds, MM:SS or HH:MM:SS. Leave both empty for the full video."}
              </p>
            </div>
          )}
        </div>

        <div
          id="url-status"
          aria-live="polite"
          className="mt-3 flex items-center justify-between rounded-xl border border-border/60 bg-bg/50 px-4 py-2.5"
        >
          <div className="flex items-center gap-2 text-xs text-text-muted">
            <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>{statusMessage || (probing ? "Probing URL..." : "Paste a link to probe")}</span>
          </div>
          <span className="hidden text-[10px] font-medium tracking-wider text-text-muted uppercase sm:inline">Enter · probe &nbsp; Ctrl+Enter · add</span>
        </div>

        {probeError && (
          <div role="alert" className="mt-3 rounded-xl border border-error/30 bg-error/10 px-4 py-3">
            <p className="text-xs font-semibold text-error">Probe failed</p>
            <p className="mt-1 text-xs text-error/90">{probeError}</p>
            <button
              type="button"
              onClick={handleProbe}
              disabled={probing || !isValid}
              className="mt-2 text-xs font-medium text-error underline underline-offset-2 disabled:opacity-50 disabled:no-underline"
            >
              {probing ? "Probing…" : "Retry probe"}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
