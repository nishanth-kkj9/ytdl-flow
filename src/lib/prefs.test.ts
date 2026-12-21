import { describe, it, expect, beforeEach } from "vitest";
import { loadPrefs, savePrefs, DEFAULT_PREFS } from "./prefs";

const KEY = "ytdl-flow:prefs:v1";

describe("prefs", () => {
  beforeEach(() => window.localStorage.clear());

  it("defaults when nothing is stored", () => {
    expect(loadPrefs()).toEqual(DEFAULT_PREFS);
  });
  it("round-trips a valid choice", () => {
    savePrefs({ mode: "video", format: "mkv", quality: "720p" });
    expect(loadPrefs()).toEqual({ mode: "video", format: "mkv", quality: "720p" });
  });
  it("rejects a format that does not belong to the mode", () => {
    window.localStorage.setItem(KEY, JSON.stringify({ mode: "audio", format: "mkv", quality: "high" }));
    expect(loadPrefs()).toEqual(DEFAULT_PREFS);
  });
  it("rejects tampered or corrupt entries", () => {
    window.localStorage.setItem(KEY, JSON.stringify({ mode: "video", format: "mp4; rm -rf", quality: "best" }));
    expect(loadPrefs()).toEqual(DEFAULT_PREFS);
    window.localStorage.setItem(KEY, "{not json");
    expect(loadPrefs()).toEqual(DEFAULT_PREFS);
  });
  it("survives storage that throws", () => {
    const orig = Storage.prototype.getItem;
    Storage.prototype.getItem = () => { throw new Error("blocked"); };
    try { expect(loadPrefs()).toEqual(DEFAULT_PREFS); } finally { Storage.prototype.getItem = orig; }
  });
});
