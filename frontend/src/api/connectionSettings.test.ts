import { afterEach, describe, expect, it, vi } from "vitest";
import {
  API_KEY_STORAGE_KEY,
  API_URL_STORAGE_KEY,
  loadConnectionSettings,
  saveConnectionSettings,
  validateApiUrl,
} from "./connectionSettings";

describe("validateApiUrl", () => {
  it("accepts an empty value, meaning 'use the built-in proxy'", () => {
    expect(validateApiUrl("")).toBeNull();
  });

  it("accepts absolute http and https URLs", () => {
    expect(validateApiUrl("http://localhost:8000")).toBeNull();
    expect(validateApiUrl("https://api.example.com/v1")).toBeNull();
  });

  it("rejects values that would send every request to the wrong place", () => {
    for (const bad of ["localhost:8000", "api.example.com", "/relative/path", "ftp://example.com", "javascript:alert(1)", "http://"]) {
      expect(validateApiUrl(bad), bad).toMatch(/full URL starting with http/i);
    }
  });
});

describe("saveConnectionSettings and loadConnectionSettings", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("stores trimmed values and reads them back", () => {
    expect(saveConnectionSettings({ apiUrl: " http://localhost:8000 ", apiKey: " secret\n" })).toBe(true);

    expect(localStorage.getItem(API_URL_STORAGE_KEY)).toBe("http://localhost:8000");
    expect(localStorage.getItem(API_KEY_STORAGE_KEY)).toBe("secret");
    expect(loadConnectionSettings()).toEqual({ apiUrl: "http://localhost:8000", apiKey: "secret" });
  });

  it("removes emptied values so the defaults apply again", () => {
    localStorage.setItem(API_URL_STORAGE_KEY, "http://old.example");
    localStorage.setItem(API_KEY_STORAGE_KEY, "old");

    expect(saveConnectionSettings({ apiUrl: "  ", apiKey: "" })).toBe(true);

    expect(localStorage.getItem(API_URL_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(API_KEY_STORAGE_KEY)).toBeNull();
    expect(loadConnectionSettings()).toEqual({ apiUrl: "", apiKey: "" });
  });

  it("reports false when the browser refuses to persist", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });

    expect(saveConnectionSettings({ apiUrl: "http://localhost:8000", apiKey: "k" })).toBe(false);
  });
});
