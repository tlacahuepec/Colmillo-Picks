import { afterEach, describe, expect, it, vi } from "vitest";
import { readStorage, removeStorage, writeStorage } from "./safeStorage";

describe("safeStorage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reads, writes and removes values through localStorage", () => {
    expect(writeStorage("colmillo:test", "value")).toBe(true);
    expect(readStorage("colmillo:test")).toBe("value");
    removeStorage("colmillo:test");
    expect(readStorage("colmillo:test")).toBeNull();
  });

  it("returns null when reading is blocked, e.g. storage disabled by the browser", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage is disabled", "SecurityError");
    });
    expect(readStorage("colmillo:test")).toBeNull();
  });

  it("reports a failed write instead of throwing", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Quota exceeded", "QuotaExceededError");
    });
    expect(writeStorage("colmillo:test", "value")).toBe(false);
  });

  it("swallows removal failures", () => {
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new DOMException("Storage is disabled", "SecurityError");
    });
    expect(() => removeStorage("colmillo:test")).not.toThrow();
  });
});
