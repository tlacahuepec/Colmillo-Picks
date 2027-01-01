import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act } from "@testing-library/react";
import React from "react";
import { diagnosticEventTime, DiagnosticsPage } from "./DiagnosticsPage";
import { api } from "../api/client";

vi.mock("../api/client", () => ({
  api: {
    listDiagnostics: vi.fn(),
    getDiagnosticDetail: vi.fn(),
    getDiagnosticEvents: vi.fn(),
    exportDiagnostic: vi.fn(),
    getDiagnosticHealth: vi.fn(),
  },
}));

const mockOperations = [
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
    events: [
      { event: "discover", stage: "discovery", level: "INFO", duration_ms: 6, timestamp: "2026-09-13T12:00:00.100Z", outcome: "success" },
      { event: "score", stage: "scoring", level: "INFO", duration_ms: 18, timestamp: "2026-09-13T12:00:00.200Z", outcome: "success" },
    ],
  },
  {
    operation_id: "op-test-102",
    service: "worker",
    sport: "soccer",
    outcome: "failed",
    duration_ms: 110,
    started_at: "2026-09-13T12:05:00Z",
    summary: "Roster discovery timed out.",
    events: [
      { event: "discover", stage: "discovery", level: "ERROR", duration_ms: 110, timestamp: "2026-09-13T12:05:01.000Z", outcome: "failed" },
    ],
  },
];

describe("DiagnosticsPage Component (ISSUE-13)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getDiagnosticHealth).mockResolvedValue({
      healthy: true,
      status: "ok",
      counters: { active_operations: 2 },
      queue_depth: 0,
    } as any);
    vi.mocked(api.listDiagnostics).mockImplementation((params: any) => Promise.resolve({
      items: params?.parent_operation_id ? [] : mockOperations,
      limit: 20,
      offset: 0,
    } as any));
    vi.mocked(api.getDiagnosticDetail).mockResolvedValue({
      operation: mockOperations[0],
      events: mockOperations[0].events,
      completeness: { status: "complete" },
    } as any);
  });

  it("renders live operations and health metrics from backend", async () => {
    render(<DiagnosticsPage />);

    expect(await screen.findByText("Diagnostics Hub")).toBeInTheDocument();
    expect(await screen.findByText("Healthy")).toBeInTheDocument();
    expect(await screen.findByText("2 Runs")).toBeInTheDocument();
    expect((await screen.findAllByText(/op-test-101/i)).length).toBeGreaterThan(0);
    expect(await screen.findByText(/op-test-102/i)).toBeInTheDocument();
    expect((await screen.findAllByText("NY Knicks vs SA Spurs")).length).toBeGreaterThan(0);
    expect(await screen.findByText("SOCCER run · op-test-")).toBeInTheDocument();
  });

  it("displays pipeline stages when operation is selected", async () => {
    render(<DiagnosticsPage />);

    expect(await screen.findByText("Pipeline Stage Progression")).toBeInTheDocument();
    expect(await screen.findByText("discovery")).toBeInTheDocument();
    expect(await screen.findByText("scoring")).toBeInTheDocument();
  });

  it("displays explicit error alert on API failure without loading mock data", async () => {
    vi.mocked(api.listDiagnostics).mockRejectedValue(new Error("Telemetry service unavailable"));

    render(<DiagnosticsPage />);

    expect(await screen.findByText("Telemetry service unavailable")).toBeInTheDocument();
    // Ensure mock data is NOT present
    expect(screen.queryByText(/op-slate-20260912-001/i)).not.toBeInTheDocument();
  });

  it("triggers sanitized diagnostic ZIP download", async () => {
    const fakeBlob = new Blob(["PK fake zip"], { type: "application/zip" });
    vi.mocked(api.exportDiagnostic).mockResolvedValue(fakeBlob as any);

    render(<DiagnosticsPage />);
    await screen.findAllByText(/op-test-101/i);

    const exportBtn = screen.getByRole("button", { name: /Sanitized Report/i });
    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(api.exportDiagnostic).toHaveBeenCalledWith("op-test-101");
    });
  });

  it("renders what to do next guidance and completeness text for selected operation", async () => {
    render(<DiagnosticsPage />);

    expect(await screen.findByText(/What to do next:/i)).toBeInTheDocument();
    expect(screen.getByText(/No action is needed\. You can download a report to keep a record\./i)).toBeInTheDocument();
    expect(screen.getByText(/Completeness:/i)).toBeInTheDocument();
  });

  it("renders event recorded cause and excluded inputs metadata", async () => {
    const opWithMetadata = {
      ...mockOperations[1],
      events: [
        {
          event: "enrich",
          stage: "enrichment",
          level: "WARNING",
          duration_ms: 45,
          timestamp: "2026-09-13T12:05:01.000Z",
          outcome: "partial",
          metadata: {
            error_code: "rate_limited",
            reason_counts: { missing_odds: 4, injury_doubt: 2 },
          },
        },
      ],
    };

    vi.mocked(api.getDiagnosticDetail).mockResolvedValue({
      operation: opWithMetadata,
      events: opWithMetadata.events,
      completeness: { status: "possibly_incomplete" },
    } as any);

    render(<DiagnosticsPage />);

    expect(await screen.findByText(/Recorded cause: rate limited/i)).toBeInTheDocument();
    expect(screen.getByText(/Excluded inputs: missing odds: 4, injury doubt: 2/i)).toBeInTheDocument();
    expect(screen.getByText(/Some diagnostic events may be missing/i)).toBeInTheDocument();
  });

  it("automatically queries and selects operation when initialOperationId is provided", async () => {
    render(<DiagnosticsPage initialOperationId="op-test-102" />);

    await waitFor(() => {
      expect(api.listDiagnostics).toHaveBeenCalledWith(
        expect.objectContaining({ operation_id: "op-test-102" })
      );
    });
  });

  it("accepts the backend event timestamp field and legacy timestamp field", () => {
    expect(diagnosticEventTime({ event: "discover", level: "INFO", ts: "2026-09-13T12:00:00Z" })).toBe("2026-09-13T12:00:00Z");
    expect(diagnosticEventTime({ event: "discover", level: "INFO", timestamp: "2026-09-13T12:00:01Z" })).toBe("2026-09-13T12:00:01Z");
  });
});

describe("DiagnosticsPage accessibility and resilience", () => {
  const createObjectURL = vi.fn(() => "blob:diagnostic");
  const revokeObjectURL = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true, writable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: revokeObjectURL, configurable: true, writable: true });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.mocked(api.getDiagnosticHealth).mockResolvedValue({ healthy: true, queue_depth: 0, counters: {} } as any);
    vi.mocked(api.listDiagnostics).mockImplementation((params: any) =>
      Promise.resolve({ items: params?.parent_operation_id ? [] : mockOperations, limit: 20, offset: 0, has_more: false } as any)
    );
    vi.mocked(api.getDiagnosticDetail).mockImplementation(async (id: string) => {
      const operation = mockOperations.find((op) => op.operation_id === id) ?? mockOperations[0];
      return { operation, events: operation.events, completeness: { status: "complete", complete: true, has_more: false } } as any;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("starts with a level-one heading and labels the search box and filters", async () => {
    render(<DiagnosticsPage />);

    expect(screen.getByRole("heading", { level: 1, name: "Diagnostics Hub" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Search by Operation ID, Pick ID or Slate ID" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /^Sport/ })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /^Outcome/ })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 2, name: "Operation Summary" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 4 })).not.toBeInTheDocument();
  });

  it("lets keyboard users pick an operation from the table and marks the current one", async () => {
    render(<DiagnosticsPage />);

    const table = await screen.findByRole("table", { name: "Diagnostic operations" });
    const first = within(table).getByRole("button", { name: "NY Knicks vs SA Spurs" });
    const second = within(table).getByRole("button", { name: /SOCCER run/ });
    await waitFor(() => expect(first).toHaveAttribute("aria-current", "true"));

    fireEvent.click(second);

    await waitFor(() => expect(api.getDiagnosticDetail).toHaveBeenLastCalledWith("op-test-102"));
    expect(second).toHaveAttribute("aria-current", "true");
    expect(first).not.toHaveAttribute("aria-current");
    expect(api.getDiagnosticDetail).toHaveBeenCalledTimes(2);
  });

  it("never invents a 3 ms duration for events that recorded none", async () => {
    const operation = {
      ...mockOperations[0],
      events: [
        { event: "discover", stage: "discovery", level: "INFO", ts: "2026-09-13T12:00:00.100Z" },
        { event: "score", stage: "scoring", level: "INFO", duration_ms: 0, ts: "2026-09-13T12:00:00.200Z" },
      ],
    };
    vi.mocked(api.getDiagnosticDetail).mockResolvedValue({ operation, events: operation.events, completeness: { status: "complete" } } as any);
    render(<DiagnosticsPage />);

    expect(await screen.findByText("discovery")).toBeInTheDocument();
    expect(screen.queryByText("3 ms")).not.toBeInTheDocument();
    expect(screen.getByText("0 ms")).toBeInTheDocument();
  });

  it("shows a dash instead of 'Invalid Date' when the start time is unreadable", async () => {
    const operation = { ...mockOperations[0], started_at: "garbage" };
    vi.mocked(api.getDiagnosticDetail).mockResolvedValue({ operation, events: [], completeness: { status: "complete" } } as any);
    render(<DiagnosticsPage />);

    expect(await screen.findByText(/Started:/)).toBeInTheDocument();
    expect(screen.queryByText(/Invalid Date/)).not.toBeInTheDocument();
  });

  it("reports a failure to load more retained events instead of failing silently", async () => {
    vi.mocked(api.getDiagnosticDetail).mockResolvedValue({
      operation: mockOperations[0],
      events: mockOperations[0].events,
      completeness: { status: "truncated", complete: false, has_more: true },
    } as any);
    vi.mocked(api.getDiagnosticEvents).mockRejectedValue(new Error("Events unavailable"));
    render(<DiagnosticsPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Load more retained events" }));

    expect(await screen.findByText(/Could not load more events: Events unavailable/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load more retained events" })).toBeEnabled();
  });

  it("releases the temporary download URL after the report is saved", async () => {
    vi.mocked(api.exportDiagnostic).mockResolvedValue(new Blob(["PK"], { type: "application/zip" }) as any);
    render(<DiagnosticsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Sanitized Report/i }));

    await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:diagnostic"), { timeout: 3000 });
    expect(screen.queryByText(/JSON summary was downloaded/)).not.toBeInTheDocument();
  });

  it("tells the user when the ZIP export failed and a JSON summary was saved instead", async () => {
    vi.mocked(api.exportDiagnostic).mockRejectedValue(new Error("Export unavailable"));
    render(<DiagnosticsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Sanitized Report/i }));

    expect(await screen.findByText(/ZIP export was unavailable, so a JSON summary was downloaded instead/)).toBeInTheDocument();
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });

  it("ignores a slow, outdated operations response after the filter changed", async () => {
    let releaseFirst: (value: unknown) => void = () => {};
    vi.mocked(api.listDiagnostics)
      .mockImplementationOnce(() => new Promise((resolve) => (releaseFirst = resolve)) as any)
      .mockImplementation((params: any) =>
        Promise.resolve({ items: params?.parent_operation_id ? [] : [{ ...mockOperations[1], operation_id: "op-failed-only" }], limit: 20, offset: 0, has_more: false } as any)
      );
    render(<DiagnosticsPage />);

    fireEvent.mouseDown(screen.getByRole("combobox", { name: /^Outcome/ }));
    fireEvent.click(await screen.findByRole("option", { name: "Failed" }));
    expect(await screen.findByRole("button", { name: /SOCCER run · op-faile/ })).toBeInTheDocument();

    await act(async () => releaseFirst({ items: mockOperations, limit: 20, offset: 0, has_more: false }));

    expect(screen.queryByRole("button", { name: "NY Knicks vs SA Spurs" })).not.toBeInTheDocument();
  });

  it("unlocks the admin view with Enter and keeps the key out of autofill", async () => {
    render(<DiagnosticsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Admin Unlock/i }));
    const keyField = await screen.findByLabelText("Admin API Key");
    expect(keyField).toHaveAttribute("autocomplete", "off");

    fireEvent.change(keyField, { target: { value: "admin-secret" } });
    fireEvent.submit(keyField.closest("form")!);

    expect(await screen.findByRole("button", { name: /Admin Active/i })).toBeInTheDocument();
    expect(await screen.findByRole("region", { name: "Admin telemetry" })).toBeInTheDocument();
  });
});
