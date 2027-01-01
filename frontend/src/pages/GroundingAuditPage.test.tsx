import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import React from "react";
import { GroundingAuditPage } from "./GroundingAuditPage";
import { api } from "../api/client";

vi.mock("../api/client", () => ({
  api: {
    runGroundingAudit: vi.fn(),
  },
}));

const mockAuditResponse = {
  summary: {
    avg_field_fill_rate: 0.95,
    avg_source_url_presence: 0.92,
    avg_critical_null_rate: 0.01,
  },
  players: [
    {
      player: "Karl-Anthony Towns",
      fill_rate: 0.96,
      source_urls_presence: 0.94,
      critical_nulls: 0,
      confidence_score: 9.5,
      consistency_cv: 0.04,
    },
  ],
  sources: [
    { domain: "nba.com", count: 12 },
    { domain: "espn.com", count: 8 },
  ],
  bible_expected: [
    { source: "espn.com", present: true },
    { source: "statmuse.com", present: true },
  ],
};

describe("GroundingAuditPage Component (ISSUE-14)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.runGroundingAudit).mockResolvedValue(mockAuditResponse as any);
  });

  it("renders page title and configuration form", () => {
    render(<GroundingAuditPage />);

    expect(screen.getByText("Grounding Quality Audit")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Run Audit/i })).toBeInTheDocument();
  });

  it("triggers audit on button click and renders results", async () => {
    render(<GroundingAuditPage />);

    const runBtn = screen.getByRole("button", { name: /Run Audit/i });
    fireEvent.click(runBtn);

    await waitFor(() => {
      expect(api.runGroundingAudit).toHaveBeenCalledWith(
        expect.objectContaining({
          num_players: 3,
          num_attempts: 2,
          use_bible_style: false,
        })
      );
    });

    expect(await screen.findByText("95.0%")).toBeInTheDocument();
    expect(await screen.findByText("Karl-Anthony Towns")).toBeInTheDocument();
    expect(await screen.findByText("nba.com")).toBeInTheDocument();
  });

  it("displays explicit error alert on API failure", async () => {
    vi.mocked(api.runGroundingAudit).mockRejectedValue(new Error("Gemini quota exceeded"));

    render(<GroundingAuditPage />);

    const runBtn = screen.getByRole("button", { name: /Run Audit/i });
    fireEvent.click(runBtn);

    expect(await screen.findByText("Gemini quota exceeded")).toBeInTheDocument();
    expect(screen.queryByText("Karl-Anthony Towns")).not.toBeInTheDocument();
  });
});

describe("GroundingAuditPage accessibility and resilience", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.runGroundingAudit).mockResolvedValue(mockAuditResponse as any);
  });

  it("starts with a level-one heading and labels every control", () => {
    render(<GroundingAuditPage />);

    expect(screen.getByRole("heading", { level: 1, name: "Grounding Quality Audit" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /^Players to Test/ })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /^Attempts Per Player/ })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Use Bible-Style Prompt/ })).toBeInTheDocument();
  });

  it("reports an honest, announced running state instead of a made-up percentage", async () => {
    let finish: (value: unknown) => void = () => {};
    vi.mocked(api.runGroundingAudit).mockReturnValue(new Promise((resolve) => (finish = resolve)) as any);
    render(<GroundingAuditPage />);

    fireEvent.click(screen.getByRole("button", { name: /Run Audit/i }));

    const status = await screen.findByText(/Running grounding audit/i);
    expect(status.closest('[role="status"]')).not.toBeNull();
    expect(screen.getByRole("button", { name: /Auditing/i })).toBeDisabled();
    // An indeterminate bar carries no value, so it cannot claim progress that is not real.
    expect(document.querySelector('[role="progressbar"][aria-valuenow]')).toBeNull();

    await act(async () => finish(mockAuditResponse));
    expect(await screen.findByText("Karl-Anthony Towns")).toBeInTheDocument();
    expect(screen.queryByText(/Running grounding audit/i)).not.toBeInTheDocument();
  });

  it("announces completion", async () => {
    render(<GroundingAuditPage />);

    fireEvent.click(screen.getByRole("button", { name: /Run Audit/i }));

    const announcement = await screen.findByText("Audit complete: 1 player evaluated.");
    expect(announcement.closest('[role="status"]')).not.toBeNull();
  });

  it("renders a dash instead of crashing when the API omits metrics", async () => {
    vi.mocked(api.runGroundingAudit).mockResolvedValue({
      summary: { avg_field_fill_rate: null },
      players: [{ player: "Single-attempt Player", fill_rate: null, source_urls_presence: undefined, critical_nulls: null, confidence_score: null, consistency_cv: null }],
      sources: [],
      bible_expected: [],
    } as any);
    render(<GroundingAuditPage />);

    fireEvent.click(screen.getByRole("button", { name: /Run Audit/i }));

    expect(await screen.findByText("Single-attempt Player")).toBeInTheDocument();
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThanOrEqual(5);
  });

  it("can be run again after a failure", async () => {
    vi.mocked(api.runGroundingAudit).mockRejectedValueOnce(new Error("Quota exceeded")).mockResolvedValue(mockAuditResponse as any);
    render(<GroundingAuditPage />);

    fireEvent.click(screen.getByRole("button", { name: /Run Audit/i }));
    expect(await screen.findByText("Quota exceeded")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Run Audit/i }));
    expect(await screen.findByText("Karl-Anthony Towns")).toBeInTheDocument();
    expect(screen.queryByText("Quota exceeded")).not.toBeInTheDocument();
  });
});
