/**
 * Remembers the last-used mode / format / quality across launches.
 * Storage can be missing or throw (private mode, blocked site data) — every
 * access is guarded, and stored values are validated against the allowed
 * lists so a stale or tampered entry can never reach the download request.
 */
export type Mode = "audio" | "video";

export interface Prefs {
  mode: Mode;
  format: string;
  quality: string;
}

export const AUDIO_FORMATS = ["mp3", "opus", "m4a", "wav"];
export const VIDEO_FORMATS = ["mp4", "webm", "mkv"];
export const AUDIO_QUALITIES = ["maximum", "high", "medium", "low"];
export const VIDEO_QUALITIES = ["best", "2160p", "1080p", "720p", "480p", "360p"];

export const DEFAULT_PREFS: Prefs = { mode: "audio", format: "mp3", quality: "high" };
const KEY = "ytdl-flow:prefs:v1";

export function loadPrefs(): Prefs {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return DEFAULT_PREFS;
    const p = JSON.parse(raw) as Partial<Prefs>;
    const mode: Mode = p.mode === "video" ? "video" : "audio";
    const formats = mode === "audio" ? AUDIO_FORMATS : VIDEO_FORMATS;
    const qualities = mode === "audio" ? AUDIO_QUALITIES : VIDEO_QUALITIES;
    if (!formats.includes(String(p.format)) || !qualities.includes(String(p.quality))) {
      return DEFAULT_PREFS;
    }
    return { mode, format: String(p.format), quality: String(p.quality) };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(prefs: Prefs): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* storage unavailable — the choice just won't persist */
  }
}
