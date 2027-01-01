import {
  AvailabilityCheckResponse,
  BatchAvailabilityResponse,
  CatalogEventItem,
  CatalogHealthSummary,
  CatalogLeaguePriority,
  CatalogRefreshJob,
  CatalogSnapshotItem,
  CatalogSportSetting,
  CreatePickPayload,
  CreateSlatePayload,
  DiagnosticDetailResponse,
  DiagnosticEventsResponse,
  DiagnosticListResponse,
  DiagnosticOperation,
  GroundingAuditResult,
  HitRateSummary,
  MatchDiscoveryRequest,
  MatchDiscoveryResponse,
  OutcomeRecord,
  PickDetail,
  PickSummary,
  SlateDetail,
  SlateListResponse,
  SlateStatus,
} from "./types";
import { ApiError } from "./errors";
import { API_KEY_STORAGE_KEY, API_URL_STORAGE_KEY } from "./connectionSettings";
import { readStorage } from "../state/safeStorage";

const DEFAULT_TIMEOUT_MS = 30_000;
/** Discovery, availability checks and audits call slow third-party providers. */
const LONG_TIMEOUT_MS = 300_000;

const getApiBase = () => {
  const custom = readStorage(API_URL_STORAGE_KEY);
  return custom ? custom.replace(/\/$/, "") : "";
};

const getApiKey = () =>
  readStorage(API_KEY_STORAGE_KEY) || (import.meta.env.VITE_API_KEY as string | undefined) || "";

async function toHttpError(response: Response): Promise<ApiError> {
  let detail = `HTTP ${response.status}: ${response.statusText}`;
  let retryAfterSeconds: number | undefined;
  try {
    const body = await response.json();
    if (body?.detail) detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
    if (typeof body?.retry_after_seconds === "number") retryAfterSeconds = body.retry_after_seconds;
  } catch {
    // Keep the status-based message when the body is empty or not JSON.
  }
  if (retryAfterSeconds === undefined) {
    const header = Number.parseInt(response.headers?.get("Retry-After") ?? "", 10);
    if (Number.isFinite(header)) retryAfterSeconds = header;
  }
  if (response.status === 429 && retryAfterSeconds !== undefined) {
    detail += ` Try again in ${retryAfterSeconds} second${retryAfterSeconds === 1 ? "" : "s"}.`;
  }
  return new ApiError(detail, { kind: "http", status: response.status, retryAfterSeconds });
}

async function readJson<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  try {
    return (await response.json()) as T;
  } catch (cause) {
    throw new ApiError("The Colmillo API returned an unreadable response.", {
      kind: "parse",
      status: response.status,
      cause,
    });
  }
}

/** Single place that authenticates, bounds waiting time and normalizes every failure into an ApiError. */
async function send<T>(
  endpoint: string,
  init: RequestInit,
  timeoutMs: number,
  read: (response: Response) => Promise<T>
): Promise<T> {
  const headers = new Headers(init.headers || {});
  const apiKey = getApiKey();
  if (apiKey) {
    headers.set("X-API-Key", apiKey);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${getApiBase()}${endpoint}`, { ...init, headers, signal: controller.signal });
    if (!response.ok) throw await toHttpError(response);
    return await read(response);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (controller.signal.aborted) {
      throw new ApiError(`The Colmillo API did not respond within ${Math.round(timeoutMs / 1000)} seconds.`, {
        kind: "timeout",
        cause: error,
      });
    }
    throw new ApiError(
      "Unable to reach the Colmillo API. Check that the service is running and that the API URL in Settings is correct.",
      { kind: "network", cause: error }
    );
  } finally {
    clearTimeout(timer);
  }
}

function request<T>(endpoint: string, options: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...init } = options;
  const headers = new Headers(init.headers || {});
  headers.set("Content-Type", "application/json");
  return send(endpoint, { ...init, headers }, timeoutMs, readJson<T>);
}

function requestBlob(endpoint: string): Promise<Blob> {
  return send(endpoint, {}, LONG_TIMEOUT_MS, (response) => response.blob());
}

export const api = {
  // --- Screen 1: Generate Pick Report ---
  discoverMatches: (payload: MatchDiscoveryRequest) =>
    request<MatchDiscoveryResponse>("/matches/discover", {
      method: "POST",
      body: JSON.stringify(payload),
      timeoutMs: LONG_TIMEOUT_MS,
    }),

  discardDiscoveryCache: (payload: MatchDiscoveryRequest) =>
    request<{ discarded: boolean }>("/matches/discover/cache", {
      method: "DELETE",
      body: JSON.stringify(payload),
    }),

  createPick: (payload: CreatePickPayload) =>
    request<{ id: string; status: string; created_at: string; operation_id?: string }>("/picks", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getPick: (pickId: string) =>
    request<PickDetail>(`/picks/${encodeURIComponent(pickId)}`),

  getPickStatus: (pickId: string) =>
    request<{ id: string; status: string; error_stage?: string; error_message?: string }>(`/picks/${encodeURIComponent(pickId)}/status`),

  checkAvailability: (pickId: string, platforms: string[] = ["prizepicks"]) =>
    request<AvailabilityCheckResponse>(`/picks/${encodeURIComponent(pickId)}/availability`, {
      method: "POST",
      body: JSON.stringify({ platforms }),
      timeoutMs: LONG_TIMEOUT_MS,
    }),

  checkAvailabilityBatch: (candidates: any[], platforms: string[] = ["prizepicks"]) =>
    request<BatchAvailabilityResponse>("/availability/check-batch", {
      method: "POST",
      body: JSON.stringify({ candidates, platforms }),
      timeoutMs: LONG_TIMEOUT_MS,
    }),

  // --- Screen 2: Pick History & Outcomes Grading ---
  listPicks: (limit: number = 20, offset: number = 0, sport?: string) => {
    let query = `/picks?limit=${limit}&offset=${offset}`;
    if (sport && sport !== "all") {
      query += `&sport=${encodeURIComponent(sport.toLowerCase())}`;
    }
    return request<{ items: PickSummary[]; limit: number; offset: number }>(query);
  },

  getOutcomes: (pickId: string) =>
    request<{ pick_id: string; items: OutcomeRecord[] }>(`/picks/${encodeURIComponent(pickId)}/outcomes`),

  recordOutcomes: (pickId: string, outcomes: OutcomeRecord[]) =>
    request<{ pick_id: string; items: OutcomeRecord[] }>(`/picks/${encodeURIComponent(pickId)}/outcomes`, {
      method: "POST",
      body: JSON.stringify({ outcomes }),
    }),

  getHitRate: (since?: string) => {
    const query = since ? `/stats/hit-rate?since=${encodeURIComponent(since)}` : "/stats/hit-rate";
    return request<HitRateSummary>(query);
  },

  // --- Screen 3: Best Today (Slate) ---
  createSlate: (payload: CreateSlatePayload) =>
    request<{ id: string; status: string; created_at: string; operation_id?: string }>("/slates", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  listSlates: (limit: number = 10, offset: number = 0) =>
    request<SlateListResponse>(
      `/slates?limit=${limit}&offset=${offset}`
    ),

  getSlate: (slateId: string) =>
    request<SlateDetail>(`/slates/${encodeURIComponent(slateId)}`),

  getSlateStatus: (slateId: string) =>
    request<SlateStatus>(`/slates/${encodeURIComponent(slateId)}/status`),

  resumeSlate: (slateId: string) =>
    request<{ id: string; status: string; created_at: string; operation_id?: string }>(`/slates/${encodeURIComponent(slateId)}/resume`, { method: "POST" }),

  // --- Screen 4: Grounding Audit ---
  runGroundingAudit: (payload: { num_players: number; num_attempts: number; use_bible_style: boolean }) =>
    request<GroundingAuditResult>("/enrichment/audit", {
      method: "POST",
      body: JSON.stringify(payload),
      timeoutMs: LONG_TIMEOUT_MS,
    }),

  // --- Screen 5: Diagnostics & Observability ---
  listDiagnostics: (params: { sport?: string; outcome?: string; service?: string; operation_id?: string; parent_operation_id?: string; since?: string; limit?: number; offset?: number }) => {
    const q = new URLSearchParams();
    if (params.sport && params.sport !== "all") q.append("sport", params.sport);
    if (params.outcome) q.append("outcome", params.outcome);
    if (params.service) q.append("service", params.service);
    if (params.operation_id) q.append("operation_id", params.operation_id);
    if (params.parent_operation_id) q.append("parent_operation_id", params.parent_operation_id);
    if (params.since) q.append("since", params.since);
    if (params.limit) q.append("limit", params.limit.toString());
    if (params.offset) q.append("offset", params.offset.toString());
    return request<DiagnosticListResponse>(`/diagnostics/operations?${q.toString()}`);
  },

  getDiagnosticDetail: (operationId: string) =>
    request<DiagnosticDetailResponse>(`/diagnostics/operations/${encodeURIComponent(operationId)}`),

  getDiagnosticEvents: (operationId: string, params: { limit?: number; offset?: number } = {}) => {
    const q = new URLSearchParams();
    if (params.limit) q.append("limit", params.limit.toString());
    if (params.offset) q.append("offset", params.offset.toString());
    return request<DiagnosticEventsResponse>(`/diagnostics/operations/${encodeURIComponent(operationId)}/events?${q.toString()}`);
  },

  exportDiagnostic: (operationId: string) =>
    requestBlob(`/diagnostics/operations/${encodeURIComponent(operationId)}/export`),

  getDiagnosticHealth: () =>
    request<{ healthy: boolean; counters?: Record<string, number>; queue_depth?: number }>("/diagnostics/health"),

  // --- Screen 6: Catalog Explorer ---
  listCatalogEvents: (params: { sport?: string; start_from?: string; start_to?: string; limit?: number; offset?: number }) => {
    const q = new URLSearchParams();
    if (params.sport && params.sport !== "all") q.append("sport", params.sport);
    if (params.start_from) q.append("start_from", params.start_from);
    if (params.start_to) q.append("start_to", params.start_to);
    if (params.limit) q.append("limit", params.limit.toString());
    if (params.offset) q.append("offset", params.offset.toString());
    return request<{ items: CatalogEventItem[]; limit: number; offset: number; catalog?: CatalogHealthSummary }>(
      `/catalog/events?${q.toString()}`
    );
  },

  getCatalogSnapshot: (eventId: string) =>
    request<CatalogSnapshotItem>(`/catalog/events/${encodeURIComponent(eventId)}/snapshot`),

  getCatalogHealth: () =>
    request<CatalogHealthSummary>("/catalog/health"),

  listCatalogSettings: () =>
    request<{ items: CatalogSportSetting[] }>("/catalog/settings"),

  updateCatalogSport: (sport: string, enabled: boolean) =>
    request<{ sport: string; enabled: boolean }>(`/catalog/settings/${encodeURIComponent(sport)}`, {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    }),

  listCatalogLeaguePriorities: () =>
    request<{ items: CatalogLeaguePriority[] }>("/catalog/league-priorities"),

  updateCatalogLeaguePriority: (sport: string, league: string, priority: number) =>
    request<CatalogLeaguePriority>("/catalog/league-priorities", {
      method: "PUT",
      body: JSON.stringify({ sport, league, priority }),
    }),

  deleteCatalogLeaguePriority: (sport: string, league: string) =>
    request<{ deleted: boolean }>(`/catalog/league-priorities/${encodeURIComponent(sport)}/${encodeURIComponent(league)}`, {
      method: "DELETE",
    }),

  refreshCatalog: (date?: string) =>
    request<{ job_id: string; status: "queued"; run_date: string }>("/catalog/refresh", {
      method: "POST",
      body: JSON.stringify(date ? { date } : {}),
    }),

  getCatalogJob: (jobId: string) =>
    request<CatalogRefreshJob>(`/catalog/jobs/${encodeURIComponent(jobId)}`),

  // --- System Health ---
  getHealth: () =>
    request<{ status: string; version: string; channel: string; commit: string; build_time: string }>("/healthz"),
};
