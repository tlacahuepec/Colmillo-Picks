import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { api } from "./client";
import { ApiError, isAuthError } from "./errors";

describe("Frontend API Client", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("uses a configured VITE_API_KEY and omits an absent default", async () => {
    let capturedHeaders: Headers | undefined;
    global.fetch = vi.fn().mockImplementation((url, options) => {
      capturedHeaders = options?.headers as Headers;
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ status: "healthy" }),
      });
    });

    await api.getHealth();
    expect(capturedHeaders?.get("X-API-Key")).toBe(import.meta.env.VITE_API_KEY || null);
  });

  it("attaches custom API key from localStorage", async () => {
    localStorage.setItem("COLMILLO_API_KEY", "custom-secret-key");
    let capturedHeaders: Headers | undefined;
    global.fetch = vi.fn().mockImplementation((url, options) => {
      capturedHeaders = options?.headers as Headers;
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ status: "healthy" }),
      });
    });

    await api.getHealth();
    expect(capturedHeaders?.get("X-API-Key")).toBe("custom-secret-key");
  });

  it("throws error with detail message on 400 Bad Request", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      statusText: "Bad Request",
      json: () => Promise.resolve({ detail: "Unsupported sport: curling" }),
    });

    await expect(
      api.createPick({
        sport: "curling",
        event_date: "2026-09-13",
        home_team: "A",
        away_team: "B",
        top_n: 5,
      })
    ).rejects.toThrow("Unsupported sport: curling");
  });

  it("throws HTTP status when error detail cannot be parsed", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      statusText: "Bad Gateway",
      json: () => Promise.reject(new Error("invalid json")),
    });

    await expect(api.getHealth()).rejects.toThrow("HTTP 502: Bad Gateway");
  });

  it("discovers matches via POST /matches/discover", async () => {
    const mockDiscoveryResponse = {
      date_utc: "2026-09-13",
      generated_at_utc: "2026-09-13T12:00:00Z",
      limit_per_sport: 3,
      results: {
        soccer: {
          matches: [
            {
              sport: "soccer",
              home_team: "Arsenal",
              away_team: "Liverpool",
              event_date: "2026-09-13",
              importance: "High",
            },
          ],
        },
      },
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockDiscoveryResponse),
    });

    const res = await api.discoverMatches({
      date: "2026-09-13",
      sports: ["soccer"],
      limit_per_sport: 3,
    });

    expect(res.results.soccer.matches[0].home_team).toBe("Arsenal");
  });

  it("creates pick and polls status", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ id: "pick-123", status: "pending", created_at: "2026-09-13T12:00:00Z" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ id: "pick-123", status: "success" }),
      });

    const createRes = await api.createPick({
      sport: "soccer",
      event_date: "2026-09-13",
      home_team: "Arsenal",
      away_team: "Liverpool",
      top_n: 5,
    });
    expect(createRes.id).toBe("pick-123");

    const statusRes = await api.getPickStatus("pick-123");
    expect(statusRes.status).toBe("success");
  });

  it("queries hit rate via GET /stats/hit-rate", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ hit_rate: 0.65, decided: 20, totals: { win: 13, loss: 7 } }),
    });

    const res = await api.getHitRate();
    expect(res.hit_rate).toBe(0.65);
    expect(res.decided).toBe(20);
  });

  it("checks batch availability via POST /availability/check-batch", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          badges: [{ player: "Saka", market: "shots", line: 2.5, status: "available", platform: "prizepicks" }],
          fallback_mode: false,
        }),
    });

    const res = await api.checkAvailabilityBatch([{ player: "Saka", market: "shots", line: 2.5 }]);
    expect(res.badges[0].status).toBe("available");
  });
});

describe("Frontend API Client resilience", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("explains network failures in plain language", async () => {
    global.fetch = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));

    const failure = await api.getHealth().catch((error) => error);

    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ kind: "network", status: 0 });
    expect(failure.message).toMatch(/Unable to reach the Colmillo API/);
  });

  it("stops waiting for a stalled request and reports a timeout", async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn().mockImplementation(
      (_url: string, init?: RequestInit) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        })
    );

    const outcome = expect(api.getHealth()).rejects.toMatchObject({ kind: "timeout" });
    await vi.advanceTimersByTimeAsync(30_000);
    await outcome;
  });

  it("exposes the HTTP status and a retry hint for rate limiting", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      statusText: "Too Many Requests",
      json: () => Promise.resolve({ detail: "Rate limit exceeded.", retry_after_seconds: 12 }),
    });

    const failure = await api.getHitRate().catch((error) => error);

    expect(failure).toMatchObject({ kind: "http", status: 429, retryAfterSeconds: 12 });
    expect(failure.message).toBe("Rate limit exceeded. Try again in 12 seconds.");
  });

  it("flags rejected credentials so the UI can point to Settings", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      statusText: "Unauthorized",
      json: () => Promise.resolve({ detail: "Invalid or missing X-API-Key header." }),
    });

    const failure = await api.getHitRate().catch((error) => error);

    expect(failure).toMatchObject({ status: 401, message: "Invalid or missing X-API-Key header." });
    expect(isAuthError(failure)).toBe(true);
    expect(isAuthError(new ApiError("Server error", { kind: "http", status: 500 }))).toBe(false);
    expect(isAuthError(new Error("401"))).toBe(false);
  });

  it("reports an unreadable success payload instead of leaking a JSON parse error", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.reject(new SyntaxError("Unexpected token < in JSON")),
    });

    await expect(api.getHealth()).rejects.toMatchObject({ kind: "parse", message: expect.stringMatching(/unreadable response/) });
  });

  it("treats an empty 204 response as success", async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: true, status: 204, json: () => Promise.reject(new SyntaxError("empty")) });

    await expect(api.discardDiscoveryCache({ date: "2026-09-13", sports: ["soccer"], limit_per_sport: 3 })).resolves.toBeUndefined();
  });

  it("URL-encodes identifiers and filters", async () => {
    const urls: string[] = [];
    global.fetch = vi.fn().mockImplementation((url: string) => {
      urls.push(url);
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ items: [] }) });
    });

    await api.getPick("a/b c");
    await api.listPicks(20, 0, "Soccer & more");

    expect(urls[0]).toBe("/picks/a%2Fb%20c");
    expect(urls[1]).toBe("/picks?limit=20&offset=0&sport=soccer%20%26%20more");
  });

  it("keeps working when the browser blocks storage access", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage is disabled", "SecurityError");
    });
    let capturedHeaders: Headers | undefined;
    global.fetch = vi.fn().mockImplementation((_url: string, options?: RequestInit) => {
      capturedHeaders = options?.headers as Headers;
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ status: "ok" }) });
    });

    await expect(api.getHealth()).resolves.toEqual({ status: "ok" });
    expect(capturedHeaders?.get("X-API-Key")).toBe(import.meta.env.VITE_API_KEY || null);
  });
});
