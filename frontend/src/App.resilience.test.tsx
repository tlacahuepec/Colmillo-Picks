import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";

vi.mock("./api/client", () => ({
  api: {
    getHealth: vi.fn().mockResolvedValue({ status: "ok" }),
    getHitRate: vi.fn().mockResolvedValue({ hit_rate: null, decided: 0 }),
    discoverMatches: vi.fn().mockResolvedValue({ results: {} }),
  },
}));

vi.mock("./pages/HistoryPage", () => ({
  HistoryPage: () => {
    throw new Error("History rendering exploded");
  },
}));

vi.mock("./pages/CatalogPage", () => ({
  // Accessing the export throws inside the lazy loader, like a browser failing to fetch a stale chunk.
  get CatalogPage(): never {
    throw new Error("Failed to fetch dynamically imported module: /assets/CatalogPage-abc123.js");
  },
}));

describe("App failure containment", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.location.hash = "";
  });

  it("keeps the shell usable when a page crashes and recovers on another page", async () => {
    window.location.hash = "history";
    render(<App />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Pick History & Grading ran into a problem");
    expect(alert).toHaveTextContent("History rendering exploded");

    fireEvent.click(screen.getByRole("tab", { name: /Generate Pick/i }));

    expect(await screen.findByText("Generate Pick Report")).toBeInTheDocument();
    expect(screen.queryByText(/ran into a problem/)).not.toBeInTheDocument();
  });

  it("asks the user to reload when a lazily loaded page is missing after a deployment", async () => {
    window.location.hash = "catalog";
    render(<App />);

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("A new version of Colmillo-Picks is available"));
    expect(screen.getByRole("button", { name: "Reload page" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Catalog Explorer/i })).toBeInTheDocument();
  });
});
