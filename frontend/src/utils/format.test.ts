import { describe, expect, it } from "vitest";
import { EMPTY_VALUE, formatDateTime, formatDuration, formatNumber, formatPercent, formatTime, parseDate } from "./format";

describe("parseDate", () => {
  it("returns null for missing or unparseable values instead of an Invalid Date", () => {
    expect(parseDate(undefined)).toBeNull();
    expect(parseDate(null)).toBeNull();
    expect(parseDate("")).toBeNull();
    expect(parseDate("not-a-date")).toBeNull();
    expect(parseDate(new Date("nope"))).toBeNull();
  });

  it("parses ISO strings, epoch milliseconds and Date instances", () => {
    expect(parseDate("2026-09-13T12:00:00Z")?.toISOString()).toBe("2026-09-13T12:00:00.000Z");
    expect(parseDate(Date.UTC(2026, 8, 13, 12))?.toISOString()).toBe("2026-09-13T12:00:00.000Z");
    const date = new Date("2026-09-13T12:00:00Z");
    expect(parseDate(date)).toBe(date);
  });
});

describe("formatDateTime and formatTime", () => {
  it("renders a localized date and time for valid input", () => {
    expect(formatDateTime("2026-09-13T12:00:00Z")).toContain("Sep");
    expect(formatTime("2026-09-13T12:00:00Z")).toMatch(/\d/);
  });

  it("never leaks 'Invalid Date' and uses the supplied fallback", () => {
    expect(formatDateTime("garbage")).toBe(EMPTY_VALUE);
    expect(formatDateTime(null, "kickoff unknown")).toBe("kickoff unknown");
    expect(formatTime(undefined)).toBe(EMPTY_VALUE);
    expect(formatTime("garbage", "Time unavailable")).toBe("Time unavailable");
  });
});

describe("formatNumber", () => {
  it("formats finite numbers with fixed digits", () => {
    expect(formatNumber(3.14159, 2)).toBe("3.14");
    expect(formatNumber(0, 1)).toBe("0.0");
    expect(formatNumber(12)).toBe("12");
  });

  it("returns the fallback for null, undefined, NaN, Infinity and non-numbers", () => {
    expect(formatNumber(null)).toBe(EMPTY_VALUE);
    expect(formatNumber(undefined, 2)).toBe(EMPTY_VALUE);
    expect(formatNumber(Number.NaN, 2)).toBe(EMPTY_VALUE);
    expect(formatNumber(Number.POSITIVE_INFINITY)).toBe(EMPTY_VALUE);
    expect(formatNumber("4" as unknown as number)).toBe(EMPTY_VALUE);
  });
});

describe("formatPercent", () => {
  it("converts a 0-1 ratio to a percentage", () => {
    expect(formatPercent(0.9512, 1)).toBe("95.1%");
    expect(formatPercent(0.5, 0)).toBe("50%");
    expect(formatPercent(0)).toBe("0.0%");
  });

  it("returns the fallback when the ratio is not a finite number", () => {
    expect(formatPercent(undefined)).toBe(EMPTY_VALUE);
    expect(formatPercent(Number.NaN)).toBe(EMPTY_VALUE);
  });
});

describe("formatDuration", () => {
  it("renders milliseconds, including a genuine zero", () => {
    expect(formatDuration(24)).toBe("24 ms");
    expect(formatDuration(0)).toBe("0 ms");
    expect(formatDuration(1234.4)).toMatch(/^1.?234 ms$/);
  });

  it("does not invent a duration when none was recorded", () => {
    expect(formatDuration(undefined)).toBe(EMPTY_VALUE);
    expect(formatDuration(null)).toBe(EMPTY_VALUE);
    expect(formatDuration(Number.NaN)).toBe(EMPTY_VALUE);
  });
});
