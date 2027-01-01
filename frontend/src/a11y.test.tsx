import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ThemeProvider } from "@mui/material/styles";
import axe from "axe-core";
import { darkTheme } from "./theme/theme";
import App from "./App";
import { ErrorBoundary } from "./components/Common/ErrorBoundary";
import { api } from "./api/client";
import {
  mockAvailabilityResponse,
  mockCreatePickResponse,
  mockDiscoveryResponse,
  mockPickDetailSuccess,
} from "./mocks/fixtures/picks";
import { mockSlateDetailSuccess } from "./mocks/fixtures/slates";

// Every API method is replaced by a mock, derived from the real client so new endpoints are covered automatically.
vi.mock("./api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api/client")>();
  return { ...actual, api: Object.fromEntries(Object.keys(actual.api).map((name) => [name, vi.fn()])) };
});

const AXE_TIMEOUT_MS = 30_000;

/**
 * Colour contrast needs real layout and painting, which jsdom does not have; palette contrast is verified
 * numerically in theme.test.ts. Everything else axe checks (names, roles, labels, landmarks, headings,
 * ARIA validity) runs here against the rendered pages.
 */
async function expectNoAccessibilityViolations() {
  const { violations } = await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } });
  expect(
    violations.map((violation) => `${violation.id} (${violation.impact}): ${violation.help}\n${violation.nodes.map((node) => `  ${node.target.join(" ")}`).join("\n")}`)
  ).toEqual([]);
}

const operations = [
  {
    operation_id: "op-test-101",
    service: "api",
    sport: "nba",
    home_team: "NY Knicks",
    away_team: "SA Spurs",
    outcome: "success",
    duration_ms: 24,
    started_at: "2026-09-13T12:00:00Z",
    updated_at: "2026-09-13T12:00:01Z",
    summary: "Generated basketball props successfully.",
    events: [{ event: "discover", stage: "discovery", level: "INFO", duration_ms: 6, ts: "2026-09-13T12:00:00.100Z", outcome: "success" }],
  },
  { operation_id: "op-test-102", service: "worker", sport: "soccer", outcome: "failed", duration_ms: 110, started_at: "2026-09-13T12:05:00Z", updated_at: "2026-09-13T12:05:01Z", summary: "Roster discovery timed out.", events: [] },
];

const catalogEvent = {
  event_id: "soccer:event:1",
  sport: "soccer",
  league: "premier_league",
  start_time: "2026-09-13T15:00:00Z",
  status: "scheduled",
  home_team: { entity_type: "team", canonical_id: "soccer:team:arsenal", display_name: "Arsenal" },
  away_team: { entity_type: "team", canonical_id: "soccer:team:chelsea", display_name: "Chelsea" },
};

const catalogSnapshot = {
  snapshot_id: "snap-1",
  event_id: "soccer:event:1",
  created_at: "2026-09-13T14:30:00Z",
  as_of: "2026-09-13T14:30:00Z",
  completeness: "COMPLETE",
  normalization_version: "v1",
  payload: {
    fields: [{ name: "markets.prizepicks", observed_at: "2026-09-13T14:25:00Z", status: "FRESH" }],
    prediction_markets: [{ market_id: "m1", market_type: "moneyline", selection: "Arsenal", displayed_price: "52%", volume: "1200", observed_at: "2026-09-13T14:30:00Z", source_url: "https://fanaticsmarkets.com/" }],
    lineups: [],
    injuries: [],
    missing_fields: ["weather"],
  },
};

const groundingAudit = {
  summary: { avg_field_fill_rate: 0.95, avg_source_url_presence: 0.9, avg_critical_null_rate: 0.01 },
  players: [{ player: "Karl-Anthony Towns", fill_rate: 0.96, source_urls_presence: 0.94, critical_nulls: 0, confidence_score: 9.5, consistency_cv: 0.04 }],
  sources: [{ domain: "nba.com", count: 12 }],
  bible_expected: [{ source: "espn.com", present: true }, { source: "statmuse.com", present: false }],
};

function arrangeApi() {
  vi.mocked(api.getHealth).mockResolvedValue({ status: "ok" } as any);
  vi.mocked(api.getHitRate).mockResolvedValue({ hit_rate: 0.68, decided: 25, totals: { win: 17, loss: 8, push: 0, void: 0 } } as any);

  vi.mocked(api.discoverMatches).mockResolvedValue(mockDiscoveryResponse);
  vi.mocked(api.createPick).mockResolvedValue(mockCreatePickResponse);
  vi.mocked(api.getPickStatus).mockResolvedValue({ id: "pick-test-123", status: "success" });
  vi.mocked(api.getPick).mockResolvedValue(mockPickDetailSuccess);
  vi.mocked(api.checkAvailability).mockResolvedValue(mockAvailabilityResponse);

  vi.mocked(api.listPicks).mockResolvedValue({
    items: [
      { id: "pick-123", created_at: "2026-09-13T10:00:00Z", match_query: "Arsenal vs Chelsea", display_title: "Arsenal vs Chelsea", sport: "soccer", status: "success", operation_id: "op-1" },
      { id: "pick-456", created_at: "2026-09-13T11:00:00Z", match_query: "Lakers vs Warriors", display_title: "Lakers vs Warriors", sport: "basketball", status: "failed" },
    ],
    limit: 20,
    offset: 0,
  } as any);
  vi.mocked(api.getOutcomes).mockResolvedValue({ pick_id: "pick-123", items: [{ rank: 1, player: "Bukayo Saka", market: "shots", result: "win", recorded_at: "2026-09-13 12:00" }] } as any);

  vi.mocked(api.listSlates).mockResolvedValue({ items: [mockSlateDetailSuccess], limit: 10, offset: 0 });
  vi.mocked(api.getSlate).mockResolvedValue(mockSlateDetailSuccess);
  vi.mocked(api.checkAvailabilityBatch).mockResolvedValue({
    badges: [{ player: "Bukayo Saka", market: "shots", line: 2.5, status: "available", platform: "prizepicks", platform_line: 2.5, url: "https://app.prizepicks.com/x" }],
    fallback_mode: false,
  });

  vi.mocked(api.runGroundingAudit).mockResolvedValue(groundingAudit as any);

  vi.mocked(api.getDiagnosticHealth).mockResolvedValue({ healthy: true, queue_depth: 0, counters: { dropped_events: 0 } });
  vi.mocked(api.listDiagnostics).mockImplementation(
    (params: any) => Promise.resolve({ items: params?.parent_operation_id ? [] : operations, limit: 20, offset: 0, has_more: false, next_offset: null }) as any
  );
  vi.mocked(api.getDiagnosticDetail).mockResolvedValue({ operation: operations[0], events: operations[0].events, completeness: { status: "complete", complete: true, has_more: false } } as any);

  vi.mocked(api.listCatalogEvents).mockResolvedValue({
    items: [catalogEvent],
    limit: 100,
    offset: 0,
    catalog: { available: true, path: "data/catalog.db", events: 1, snapshots: 1, observations: 1, raw_archives: 1 },
  } as any);
  vi.mocked(api.listCatalogSettings).mockResolvedValue({ items: [{ sport: "baseball", enabled: true, retained_events: 0, discovered_at: "2026-09-19T00:00:00Z", updated_at: "2026-09-19T00:00:00Z" }] });
  vi.mocked(api.listCatalogLeaguePriorities).mockResolvedValue({ items: [{ sport: "soccer", league: "premier_league", priority: 89, updated_at: "2026-09-19T00:00:00Z" }] });
  vi.mocked(api.getCatalogSnapshot).mockResolvedValue(catalogSnapshot as any);
}

function renderApp(page: string) {
  window.location.hash = page;
  return render(
    <ThemeProvider theme={darkTheme}>
      <App />
    </ThemeProvider>
  );
}

describe("accessibility (axe)", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    arrangeApi();
  });

  it("Generate Pick: empty form", async () => {
    renderApp("generate");
    await screen.findByRole("heading", { level: 1, name: "Generate Pick Report" });
    await screen.findByText("API Optimal");
    await expectNoAccessibilityViolations();
  }, AXE_TIMEOUT_MS);

  it("Generate Pick: suggestions, report, raw data and availability", async () => {
    renderApp("generate");
    fireEvent.click(await screen.findByRole("button", { name: /Discover Today's Matches/i }));
    await screen.findByText(/Arsenal vs Liverpool/i);
    fireEvent.change(screen.getByLabelText(/Home team/i), { target: { value: "Arsenal" } });
    fireEvent.change(screen.getByLabelText(/Away team/i), { target: { value: "Liverpool" } });
    fireEvent.click(screen.getByRole("button", { name: /^Generate$/i }));
    await screen.findByText("Availability Check", {}, { timeout: 5000 });
    await expectNoAccessibilityViolations();
  }, AXE_TIMEOUT_MS);

  it("Generate Pick: validation errors", async () => {
    renderApp("generate");
    fireEvent.click(await screen.findByRole("button", { name: /^Generate$/i }));
    await screen.findByText("Home team is required");
    await expectNoAccessibilityViolations();
  }, AXE_TIMEOUT_MS);

  it("Pick History", async () => {
    renderApp("history");
    await screen.findByRole("heading", { level: 1, name: "Pick History" });
    await screen.findByRole("button", { name: /Save outcomes/i });
    await expectNoAccessibilityViolations();
  }, AXE_TIMEOUT_MS);

  it("Best Today Slate: candidates with availability link", async () => {
    renderApp("slate");
    await screen.findAllByText(/Bukayo Saka/i);
    fireEvent.click(screen.getByRole("button", { name: /Check Availability/i }));
    await screen.findByRole("link", { name: /Open Bukayo Saka on prizepicks/ });
    await expectNoAccessibilityViolations();
  }, AXE_TIMEOUT_MS);

  it("Grounding Audit: results", async () => {
    renderApp("grounding");
    fireEvent.click(await screen.findByRole("button", { name: /Run Audit/i }));
    await screen.findByText("Karl-Anthony Towns");
    await expectNoAccessibilityViolations();
  }, AXE_TIMEOUT_MS);

  it("Diagnostics Hub", async () => {
    renderApp("diagnostics");
    await screen.findByRole("heading", { level: 2, name: "Pipeline Stage Progression" });
    await expectNoAccessibilityViolations();
  }, AXE_TIMEOUT_MS);

  it("Catalog Explorer, including the snapshot dialog", async () => {
    renderApp("catalog");
    await screen.findByText("Arsenal vs Chelsea");
    await expectNoAccessibilityViolations();

    fireEvent.click(screen.getByRole("button", { name: /Inspect Snapshot/i }));
    await screen.findByRole("dialog", { name: "Canonical Snapshot Inspection" });
    await expectNoAccessibilityViolations();
  }, AXE_TIMEOUT_MS);

  it("Connection settings dialog", async () => {
    renderApp("generate");
    fireEvent.click(await screen.findByRole("button", { name: /Configure API Credentials/i }));
    await screen.findByRole("dialog", { name: "Connection Settings" });
    await expectNoAccessibilityViolations();
  }, AXE_TIMEOUT_MS);

  it("page failure fallback", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const Crash = () => {
      throw new Error("Render failure");
    };
    render(
      <ThemeProvider theme={darkTheme}>
        <main>
          <h1>Colmillo-Picks</h1>
          <ErrorBoundary label="Generate Pick">
            <Crash />
          </ErrorBoundary>
        </main>
      </ThemeProvider>
    );
    await screen.findByRole("alert");
    await expectNoAccessibilityViolations();
    vi.restoreAllMocks();
  }, AXE_TIMEOUT_MS);
});
