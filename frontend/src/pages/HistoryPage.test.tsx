import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within, act } from "@testing-library/react";
import React from "react";
import { HistoryPage } from "./HistoryPage";
import { api } from "../api/client";

vi.mock("../api/client", () => ({
  api: {
    listPicks: vi.fn(),
    getPick: vi.fn(),
    getOutcomes: vi.fn(),
    recordOutcomes: vi.fn(),
    getHitRate: vi.fn(),
  },
}));

const mockPicks = [
  {
    id: "pick-123",
    created_at: "2026-09-13T10:00:00Z",
    match_query: "Arsenal vs Chelsea",
    display_title: "Arsenal vs Chelsea",
    sport: "soccer",
    status: "success",
    operation_id: "op-123",
    competition: "Premier League",
  },
  {
    id: "pick-456",
    created_at: "2026-09-13T11:00:00Z",
    match_query: "Lakers vs Warriors",
    display_title: "Lakers vs Warriors",
    sport: "basketball",
    status: "failed",
    operation_id: "op-456",
    competition: "NBA",
  },
];

const mockDetailPick123 = {
  id: "pick-123",
  created_at: "2026-09-13T10:00:00Z",
  match_query: "Arsenal vs Chelsea",
  display_title: "Arsenal vs Chelsea",
  sport: "soccer",
  status: "success",
  operation_id: "op-123",
  report_markdown: "# Match Pick Report\n\nArsenal to win.",
  scores: [
    { rank: 1, subject_name: "Bukayo Saka", market: "shots_on_target", line: 1.5, direction: "over", score: 0.85 },
    { rank: 2, subject_name: "Cole Palmer", market: "assists", line: 0.5, direction: "over", score: 0.78 },
  ],
  request: { sport: "soccer", home_team: "Arsenal", away_team: "Chelsea" },
};

describe("HistoryPage Component (ISSUE-11 & ISSUE-12)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getHitRate).mockResolvedValue({
      hit_rate: 0.684,
      decided: 25,
      totals: { win: 17, loss: 8, push: 0, void: 0 },
    } as any);
    vi.mocked(api.listPicks).mockResolvedValue({
      items: mockPicks,
      limit: 20,
      offset: 0,
    } as any);
    vi.mocked(api.getPick).mockResolvedValue(mockDetailPick123 as any);
    vi.mocked(api.getOutcomes).mockResolvedValue({
      pick_id: "pick-123",
      items: [
        { rank: 1, player: "Bukayo Saka", market: "shots_on_target", result: "win", recorded_at: "2026-09-13 12:00" },
      ],
    } as any);
  });

  it("renders page header, hit rate badge, and initial pick list", async () => {
    render(<HistoryPage />);

    expect(await screen.findByText("Pick History")).toBeInTheDocument();
    expect(await screen.findByText("68.4%")).toBeInTheDocument();
    expect(await screen.findByText("17W / 8L of 25")).toBeInTheDocument();
    expect((await screen.findAllByText("Arsenal vs Chelsea")).length).toBeGreaterThan(0);
  });

  it("auto-selects first pick and renders report markdown and outcomes", async () => {
    render(<HistoryPage />);

    expect(await screen.findByText(/Arsenal to win/i)).toBeInTheDocument();
    expect((await screen.findAllByText(/Bukayo Saka/i)).length).toBeGreaterThan(0);
    expect(await screen.findByRole("button", { name: /Save outcomes/i })).toBeInTheDocument();
  });

  it("filters picks by sport when sport dropdown is changed", async () => {
    render(<HistoryPage />);
    await screen.findAllByText("Arsenal vs Chelsea");

    const sportCombobox = screen.getAllByRole("combobox")[0];
    fireEvent.mouseDown(sportCombobox);

    const soccerOption = await screen.findByRole("option", { name: "Soccer" });
    fireEvent.click(soccerOption);

    await waitFor(() => {
      expect(api.listPicks).toHaveBeenCalledWith(20, 0, "soccer");
    });
  });

  it("does not submit ungraded rows", async () => {
    render(<HistoryPage />);

    const saveButton = await screen.findByRole("button", { name: /Save outcomes/i });
    expect(saveButton).toBeDisabled();
    expect(api.recordOutcomes).not.toHaveBeenCalled();
  });

  it("saves only the explicitly changed outcome and refreshes hit rate", async () => {
    vi.mocked(api.recordOutcomes).mockResolvedValue({
      pick_id: "pick-123",
      items: [
        { rank: 2, player: "Cole Palmer", market: "assists", result: "loss" },
      ],
    } as any);

    render(<HistoryPage />);
    const outcomeSelect = await screen.findByLabelText("Outcome for rank 2");
    fireEvent.mouseDown(outcomeSelect);
    fireEvent.click(await screen.findByRole("option", { name: "loss" }));
    const saveButton = await screen.findByRole("button", { name: /Save outcomes/i });
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(api.recordOutcomes).toHaveBeenCalledWith("pick-123", [
        { rank: 2, player: "Cole Palmer", market: "assists", result: "loss" },
      ]);
      expect(screen.getByText("Outcomes successfully saved.")).toBeInTheDocument();
    });
  });

  it("keeps the selected outcome after a save failure", async () => {
    vi.mocked(api.recordOutcomes).mockRejectedValue(new Error("Could not save outcome"));
    render(<HistoryPage />);

    const outcomeSelect = await screen.findByLabelText("Outcome for rank 2");
    fireEvent.mouseDown(outcomeSelect);
    fireEvent.click(await screen.findByRole("option", { name: "loss" }));
    const saveButton = await screen.findByRole("button", { name: /Save outcomes/i });
    fireEvent.click(saveButton);

    expect(await screen.findByText("Could not save outcome")).toBeInTheDocument();
    expect(saveButton).toBeEnabled();
  });

  it("handles list fetch error gracefully", async () => {
    vi.mocked(api.listPicks).mockRejectedValue(new Error("Failed to fetch past runs"));

    render(<HistoryPage />);

    expect(await screen.findByText("Failed to fetch past runs")).toBeInTheDocument();
  });

  it("renders the API display title for a recoverable legacy blank match query", async () => {
    vi.mocked(api.listPicks).mockResolvedValueOnce({
      items: [{
        ...mockPicks[0],
        id: "pick-recovered",
        match_query: "",
        display_title: "Kansas City Chiefs vs Buffalo Bills · 2026-09-21",
      }],
      limit: 20,
      offset: 0,
    } as any);
    vi.mocked(api.getPick).mockResolvedValueOnce({
      ...mockDetailPick123,
      id: "pick-recovered",
      match_query: "",
      display_title: "Kansas City Chiefs vs Buffalo Bills · 2026-09-21",
    } as any);

    render(<HistoryPage />);

    expect(await screen.findAllByText("Kansas City Chiefs vs Buffalo Bills · 2026-09-21")).toHaveLength(2);
    expect(screen.queryByText("Untitled Match")).not.toBeInTheDocument();
  });

  it("navigates to diagnostics when View Diagnostics is clicked", async () => {
    const handleDiagnostics = vi.fn();
    render(<HistoryPage onNavigateToDiagnostics={handleDiagnostics} />);

    const diagButton = await screen.findByRole("button", { name: /View Diagnostics/i });
    fireEvent.click(diagButton);

    expect(handleDiagnostics).toHaveBeenCalledWith("op-123");
  });

  it("renders match_inputs accordion when present in pick details", async () => {
    vi.mocked(api.getPick).mockResolvedValueOnce({
      ...mockDetailPick123,
      status: "success",
      match_inputs: {
        home_lineup_confirmed: true,
        weather_condition: "Clear",
      },
    } as any);

    render(<HistoryPage />);

    expect(await screen.findByText("Match Inputs")).toBeInTheDocument();
    expect(screen.getByText(/home_lineup_confirmed/i)).toBeInTheDocument();
  });
});

describe("HistoryPage accessibility and resilience", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getHitRate).mockResolvedValue({ hit_rate: 0.5, decided: 4, totals: { win: 2, loss: 2 } } as any);
    vi.mocked(api.listPicks).mockResolvedValue({ items: mockPicks, limit: 20, offset: 0 } as any);
    vi.mocked(api.getPick).mockImplementation(async (id: string) =>
      id === "pick-456"
        ? ({ ...mockDetailPick123, id: "pick-456", display_title: "Lakers vs Warriors", status: "failed", error_stage: "scoring", error_message: "No data", scores: [] } as any)
        : (mockDetailPick123 as any)
    );
    vi.mocked(api.getOutcomes).mockResolvedValue({ pick_id: "pick-123", items: [] } as any);
  });

  it("starts with a level-one heading and labels the filters", async () => {
    render(<HistoryPage />);

    expect(screen.getByRole("heading", { level: 1, name: "Pick History" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /^Filter by sport/ })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Page size" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 2, name: "Arsenal vs Chelsea" })).toBeInTheDocument();
  });

  it("does not print a stray 0 under the win/loss record when there are no pushes or voids", async () => {
    vi.mocked(api.getHitRate).mockResolvedValue({ hit_rate: 0.684, decided: 25, totals: { win: 17, loss: 8, push: 0, void: 0 } } as any);
    render(<HistoryPage />);

    const record = await screen.findByText("17W / 8L of 25");
    expect(record.parentElement).toHaveTextContent(/^17W \/ 8L of 25$/);
  });

  it("shows pushes and voids when there are some", async () => {
    vi.mocked(api.getHitRate).mockResolvedValue({ hit_rate: 0.5, decided: 4, totals: { win: 2, loss: 2, push: 1, void: 0 } } as any);
    render(<HistoryPage />);

    expect(await screen.findByText("push: 1 · void: 0")).toBeInTheDocument();
  });

  it("lists past runs as buttons that keyboard users can operate and marks the current one", async () => {
    render(<HistoryPage />);

    const list = await screen.findByRole("list", { name: "Past runs" });
    const first = within(list).getByRole("button", { name: /Arsenal vs Chelsea/ });
    const second = within(list).getByRole("button", { name: /Lakers vs Warriors/ });
    await waitFor(() => expect(first).toHaveAttribute("aria-current", "true"));

    fireEvent.click(second);

    await waitFor(() => expect(second).toHaveAttribute("aria-current", "true"));
    expect(first).not.toHaveAttribute("aria-current");
    expect(api.getPick).toHaveBeenLastCalledWith("pick-456");
    expect(await screen.findByText(/Pipeline failed at stage/)).toBeInTheDocument();
  });

  it("shows readable local times instead of raw ISO timestamps", async () => {
    render(<HistoryPage />);

    const list = await screen.findByRole("list", { name: "Past runs" });
    expect(within(list).queryByText("2026-09-13T10:00:00Z")).not.toBeInTheDocument();
    expect(within(list).getAllByText(/Sep 1[34]/).length).toBeGreaterThan(0);
  });

  it("reloads the list once when the page size is committed, not on every drag step", async () => {
    render(<HistoryPage />);
    await screen.findByRole("list", { name: "Past runs" });
    expect(api.listPicks).toHaveBeenCalledTimes(1);

    const slider = screen.getByRole("slider", { name: "Page size" });
    const track = slider.closest(".MuiSlider-root") as HTMLElement;
    vi.spyOn(track, "getBoundingClientRect").mockReturnValue({ left: 0, right: 100, width: 100, top: 0, bottom: 10, height: 10, x: 0, y: 0, toJSON: () => ({}) });

    fireEvent.mouseDown(track, { clientX: 30, buttons: 1 });
    fireEvent.mouseMove(document, { clientX: 60, buttons: 1 });
    expect(api.listPicks).toHaveBeenCalledTimes(1);

    fireEvent.mouseUp(document, { clientX: 60 });

    await waitFor(() => expect(api.listPicks).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.listPicks).mock.calls[1][0]).toBeGreaterThan(20);
  });

  it("ignores a slow, outdated list response after the filter changed", async () => {
    let releaseFirst: (value: unknown) => void = () => {};
    vi.mocked(api.listPicks)
      .mockImplementationOnce(() => new Promise((resolve) => (releaseFirst = resolve)) as any)
      .mockResolvedValueOnce({ items: [{ ...mockPicks[1], id: "pick-soccer", display_title: "Roma vs Lazio" }], limit: 20, offset: 0 } as any);
    render(<HistoryPage />);

    fireEvent.mouseDown(screen.getAllByRole("combobox")[0]);
    fireEvent.click(await screen.findByRole("option", { name: "Soccer" }));
    expect(await screen.findByRole("button", { name: /Roma vs Lazio/ })).toBeInTheDocument();

    await act(async () => releaseFirst({ items: mockPicks, limit: 20, offset: 0 }));

    expect(screen.queryByRole("button", { name: /Arsenal vs Chelsea/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Roma vs Lazio/ })).toBeInTheDocument();
  });

  it("offers a retry when the list or the selected run cannot be loaded", async () => {
    vi.mocked(api.listPicks).mockRejectedValueOnce(new Error("List unavailable")).mockResolvedValue({ items: mockPicks, limit: 20, offset: 0 } as any);
    vi.mocked(api.getPick).mockRejectedValueOnce(new Error("Detail unavailable")).mockResolvedValue(mockDetailPick123 as any);
    render(<HistoryPage />);

    expect(await screen.findByText("List unavailable")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("Detail unavailable")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("heading", { level: 2, name: "Arsenal vs Chelsea" })).toBeInTheDocument();
  });

  it("announces a saved grade politely", async () => {
    vi.mocked(api.recordOutcomes).mockResolvedValue({ pick_id: "pick-123", items: [{ rank: 1, player: "Bukayo Saka", market: "shots_on_target", result: "win" }] } as any);
    render(<HistoryPage />);

    fireEvent.mouseDown(await screen.findByLabelText("Outcome for rank 1"));
    fireEvent.click(await screen.findByRole("option", { name: "win" }));
    fireEvent.click(await screen.findByRole("button", { name: /Save outcomes/i }));

    const confirmation = await screen.findByText("Outcomes successfully saved.");
    expect(confirmation.closest('[role="status"]')).not.toBeNull();
  });
});
