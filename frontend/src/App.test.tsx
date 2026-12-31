import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import React from "react";
import App from "./App";

// Mock the API client
vi.mock("./api/client", () => ({
  api: {
    getHealth: vi.fn().mockResolvedValue({ status: "ok", version: "0.9.0" }),
    getHitRate: vi.fn().mockResolvedValue({ hit_rate: 0.68, decided: 25, totals: { win: 17, loss: 8 } }),
    discoverMatches: vi.fn().mockResolvedValue({ results: {} }),
    listPicks: vi.fn().mockResolvedValue({ items: [], limit: 20, offset: 0 }),
    getOutcomes: vi.fn().mockResolvedValue({ pick_id: "", items: [] }),
  },
}));

describe("App Smoke Test", () => {
  beforeEach(() => {
    window.location.hash = "";
  });

  it("renders the main brand header", async () => {
    render(<App />);
    expect(await screen.findByText(/Colmillo/i)).toBeInTheDocument();
  });

  it("loads pages lazily behind an announced loading state", async () => {
    window.location.hash = "grounding";
    render(<App />);

    expect(screen.getByText("Loading page...").closest('[role="status"]')).not.toBeNull();
    expect(await screen.findByText("Grounding Quality Audit")).toBeInTheDocument();
  });

  it("names the browser tab after the current page and follows navigation", async () => {
    render(<App />);
    await waitFor(() => expect(document.title).toBe("Generate Pick · Colmillo-Picks"));

    fireEvent.click(screen.getByRole("tab", { name: /Pick History/i }));

    await waitFor(() => expect(document.title).toBe("Pick History & Grading · Colmillo-Picks"));
    expect(window.location.hash).toBe("#history");
  });

  it("opens the page named in the URL hash", async () => {
    window.location.hash = "grounding";
    render(<App />);

    expect(screen.getByRole("tab", { name: /Grounding Audit/i })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText("Grounding Quality Audit")).toBeInTheDocument();
  });
});
