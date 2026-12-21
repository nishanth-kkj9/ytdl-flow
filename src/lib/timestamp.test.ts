import { describe, it, expect } from "vitest";
import { parseTimestamp, checkTrim } from "./timestamp";

describe("parseTimestamp", () => {
  it.each([
    ["90", 90],
    ["1:30", 90],
    ["01:02:03", 3723],
    ["0:00", 0],
    ["12.5", 12.5],
  ])("accepts %s", (text, expected) => {
    expect(parseTimestamp(text)).toBe(expected);
  });
  it.each(["", "  ", "abc", "-5", "1:2:3:4", "1:xx", "99999999", "1e3"])("rejects %j", (text) => {
    expect(parseTimestamp(text)).toBeNull();
  });
});

describe("checkTrim", () => {
  it("both empty means no trim", () => {
    expect(checkTrim("", " ")).toEqual({ kind: "none" });
  });
  it("one bound only is an error (server requires both)", () => {
    expect(checkTrim("0:10", "").kind).toBe("error");
    expect(checkTrim("", "0:10").kind).toBe("error");
  });
  it("end must follow start", () => {
    expect(checkTrim("1:00", "0:30").kind).toBe("error");
    expect(checkTrim("1:00", "1:00").kind).toBe("error");
  });
  it("start must be inside the video when the duration is known", () => {
    expect(checkTrim("5:00", "6:00", 120).kind).toBe("error");
    expect(checkTrim("0:10", "6:00", 120).kind).toBe("ok");
  });
  it("returns seconds for a valid window", () => {
    expect(checkTrim("0:10", "1:30")).toEqual({ kind: "ok", window: { start: 10, end: 90 } });
  });
});
