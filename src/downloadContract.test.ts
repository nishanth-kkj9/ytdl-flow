import { describe, expect, it } from "vitest";
import fixture from "../references/contracts/download-contract.v1.json";
import type { ContentMode, DownloadStatus, HistoryItem } from "./types";

/**
 * Golden contract test.
 *
 * references/contracts/download-contract.v1.json is pinned by every layer:
 * Python (engine events), the Node server (persisted record), this frontend
 * (HistoryItem + live events), and WinUI (DownloadHistoryRecord +
 * EngineEventMessage). A rename or dropped field must fail here, not silently
 * blank the History page or freeze a progress bar.
 */

const record = fixture.history_record;
// The JSON import widens these values to string; the runtime checks below pin
// the allowed values, then narrow them for the HistoryItem assignment.
const typed: HistoryItem = {
  ...record,
  type: record.type as ContentMode,
  status: record.status as DownloadStatus,
};

describe("golden history contract", () => {
  it("has exactly the fields the HistoryItem type expects", () => {
    expect(Object.keys(record).sort()).toEqual([
      "downloaded_at",
      "duration",
      "filepath",
      "fmt",
      "id",
      "size",
      "status",
      "title",
      "type",
      "url",
    ]);
    expect(["audio", "video"]).toContain(record.type);
    expect(["queued", "downloading", "completed", "failed", "cancelled"]).toContain(
      record.status,
    );
  });

  it("derives its string fields from the engine result event", () => {
    expect(typed.id).toBe(fixture.events.result.id);
    expect(typed.url).toBe(fixture.events.result.url);
    expect(typed.title).toBe(fixture.events.result.title);
    expect(typed.fmt).toBe(fixture.events.result.fmt);
    expect(typed.filepath).toBe(fixture.events.result.filepath);
    // The server stringifies these two on the way into history.
    expect(typed.size).toBe(String(fixture.events.result.file_size));
    expect(typed.duration).toBe(String(fixture.events.result.duration));
  });
});

describe("golden live-event contract", () => {
  const events = fixture.events;

  it("carries every event both clients subscribe to", () => {
    expect(Object.keys(events).sort()).toEqual([
      "cancelled",
      "download_retry",
      "download_started",
      "error",
      "probe_result",
      "progress",
      "result",
    ]);
    for (const [name, event] of Object.entries(events)) {
      expect(event.type).toBe(name);
      expect(typeof event.id).toBe("string");
      expect(event.id.length).toBeGreaterThan(0);
    }
  });

  it("keeps the numeric progress fields the queue reads", () => {
    // useEngineEvents coerces these with Number(payload.x ?? 0).
    expect(Number(events.progress.downloaded)).toBe(524288);
    expect(Number(events.progress.total)).toBe(1234567);
    expect(Number(events.progress.speed)).toBe(1048576);
    expect(Number(events.progress.total)).toBeGreaterThan(0);
  });

  it("keeps the terminal and retry fields the queue reads", () => {
    expect(Boolean(events.result.success)).toBe(true);
    expect(typeof events.result.fmt).toBe("string");
    expect(typeof events.result.filepath).toBe("string");
    expect(Number(events.download_retry.attempt)).toBe(1);
    expect(Number(events.download_retry.delay_seconds)).toBe(2);
    expect(typeof events.error.error_type).toBe("string");
    expect(typeof events.error.error).toBe("string");
  });

  it("keeps a usable probe metadata payload", () => {
    expect(events.probe_result.success).toBe(true);
    expect(typeof events.probe_result.info.title).toBe("string");
    expect(typeof events.probe_result.info.uploader).toBe("string");
    expect(typeof events.probe_result.info.url).toBe("string");
    expect(Number(events.probe_result.info.duration)).toBe(212.5);
  });
});
