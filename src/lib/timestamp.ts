/**
 * Timestamp helpers for the optional trim window.
 *
 * `parseTimestamp` mirrors `parseTimestamp` in web/lib/validate.mjs (and
 * engine.parse_timestamp): seconds, MM:SS or HH:MM:SS, non-negative, < 7 days.
 * The server stays the authority; this copy only gives instant feedback.
 */
export function parseTimestamp(text: string): number | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(":");
  if (parts.length > 3) return null;
  const nums = parts.map((p) => (/^\d+(\.\d+)?$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  let total: number;
  if (nums.length === 1) total = nums[0]!;
  else if (nums.length === 2) total = nums[0]! * 60 + nums[1]!;
  else total = nums[0]! * 3600 + nums[1]! * 60 + nums[2]!;
  return total >= 0 && total < 86400 * 7 ? total : null;
}

export interface TrimWindow {
  start: number;
  end: number;
}

export type TrimCheck =
  | { kind: "none" }
  | { kind: "ok"; window: TrimWindow }
  | { kind: "error"; message: string };

/** Validate the two trim inputs. Both empty = no trim; one empty = error. */
export function checkTrim(startText: string, endText: string, duration?: number): TrimCheck {
  const s = startText.trim();
  const e = endText.trim();
  if (!s && !e) return { kind: "none" };
  if (!s || !e) return { kind: "error", message: "Enter both a start and an end time." };
  const start = parseTimestamp(s);
  const end = parseTimestamp(e);
  if (start === null || end === null) {
    return { kind: "error", message: "Use seconds, MM:SS or HH:MM:SS." };
  }
  if (end <= start) return { kind: "error", message: "End must be after start." };
  if (duration != null && duration > 0 && start >= duration) {
    return { kind: "error", message: "Start is past the end of the video." };
  }
  return { kind: "ok", window: { start, end } };
}
