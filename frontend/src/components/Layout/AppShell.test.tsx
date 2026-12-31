import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import React from "react";
import { AppShell } from "./AppShell";
import { api } from "../../api/client";
import { ApiError } from "../../api/errors";
import { reloadPage } from "../../utils/browser";

vi.mock("../../api/client", () => ({
  api: {
    getHealth: vi.fn(),
    getHitRate: vi.fn(),
  },
}));

vi.mock("../../utils/browser", () => ({ reloadPage: vi.fn() }));

describe("AppShell Component (ISSUE-06)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders live hit rate percentage when available", async () => {
    vi.mocked(api.getHealth).mockResolvedValue({ status: "ok" } as any);
    vi.mocked(api.getHitRate).mockResolvedValue({
      hit_rate: 0.75,
      decided: 12,
      totals: { win: 9, loss: 3, push: 0, void: 0 },
    } as any);

    render(
      <AppShell currentTab="generate" onTabChange={() => {}}>
        <div>Main Content</div>
      </AppShell>
    );

    expect(await screen.findByText("75.0% Win Rate")).toBeInTheDocument();
    expect(await screen.findByText("API Optimal")).toBeInTheDocument();
  });

  it("gracefully falls back to 'No graded picks' and 'API Offline' on error", async () => {
    vi.mocked(api.getHealth).mockRejectedValue(new Error("Connection refused"));
    vi.mocked(api.getHitRate).mockRejectedValue(new Error("API offline"));

    render(
      <AppShell currentTab="generate" onTabChange={() => {}}>
        <div>Main Content</div>
      </AppShell>
    );

    expect(await screen.findByText("No graded picks")).toBeInTheDocument();
    expect(await screen.findByText("API Offline")).toBeInTheDocument();
  });

  it("triggers onTabChange when navigation tab is clicked", async () => {
    vi.mocked(api.getHealth).mockResolvedValue({ status: "ok" } as any);
    vi.mocked(api.getHitRate).mockResolvedValue({ hit_rate: null, decided: 0 } as any);
    const handleTabChange = vi.fn();

    render(
      <AppShell currentTab="generate" onTabChange={handleTabChange}>
        <div>Main Content</div>
      </AppShell>
    );

    await screen.findByText("API Optimal");
    const slateTab = screen.getByRole("tab", { name: /Best Today Slate/i });
    fireEvent.click(slateTab);

    expect(handleTabChange).toHaveBeenCalledWith("slate");
  });
});

function renderShell(currentTab = "generate") {
  return render(
    <AppShell currentTab={currentTab} onTabChange={() => {}}>
      <div>Main Content</div>
    </AppShell>
  );
}

function mockHealthyApi() {
  vi.mocked(api.getHealth).mockResolvedValue({ status: "ok" } as any);
  vi.mocked(api.getHitRate).mockResolvedValue({ hit_rate: 0.5, decided: 4, totals: { win: 2, loss: 2 } } as any);
}

describe("AppShell landmarks and navigation semantics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHealthyApi();
  });

  it("offers a skip link that focuses the main region without touching the route", async () => {
    renderShell();
    await screen.findByText("API Optimal");

    fireEvent.click(screen.getByRole("link", { name: "Skip to main content" }));

    expect(screen.getByRole("main")).toHaveFocus();
    expect(window.location.hash).not.toBe("#main-content");
  });

  it("places page content in a main landmark and a tabpanel named by the selected tab", async () => {
    renderShell("history");
    await screen.findByText("API Optimal");

    const selectedTab = screen.getByRole("tab", { name: /Pick History/i });
    const panel = screen.getByRole("tabpanel");

    expect(selectedTab).toHaveAttribute("aria-selected", "true");
    expect(selectedTab).toHaveAttribute("aria-controls", panel.id);
    expect(panel).toHaveAccessibleName(/Pick History & Grading/);
    expect(screen.getByRole("main")).toContainElement(panel);
    expect(panel).toHaveTextContent("Main Content");
  });

  it("leaves the level-one heading to each page rather than the brand", async () => {
    renderShell();
    await screen.findByText("API Optimal");

    expect(screen.queryAllByRole("heading")).toHaveLength(0);
  });
});

describe("AppShell API status", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("says it is checking instead of claiming an outage before the first health response", async () => {
    let resolveHealth: (value: unknown) => void = () => {};
    vi.mocked(api.getHealth).mockReturnValue(new Promise((resolve) => (resolveHealth = resolve)) as any);
    vi.mocked(api.getHitRate).mockResolvedValue({ hit_rate: null, decided: 0 } as any);

    renderShell();

    expect(screen.getByText("Checking API…")).toBeInTheDocument();
    expect(screen.queryByText("API Offline")).not.toBeInTheDocument();

    await act(async () => resolveHealth({ status: "ok" }));
    expect(await screen.findByText("API Optimal")).toBeInTheDocument();
  });

  it("points to connection settings when the API rejects the API key", async () => {
    vi.mocked(api.getHealth).mockResolvedValue({ status: "ok" } as any);
    vi.mocked(api.getHitRate).mockRejectedValue(
      new ApiError("Invalid or missing X-API-Key header.", { kind: "http", status: 401 })
    );

    renderShell();

    const chip = await screen.findByRole("button", { name: /API key rejected/i });
    expect(screen.queryByText("API Optimal")).not.toBeInTheDocument();

    fireEvent.click(chip);
    expect(await screen.findByRole("dialog", { name: "Connection Settings" })).toBeInTheDocument();
  });

  it("re-checks the API every minute and reports an outage", async () => {
    vi.useFakeTimers();
    vi.mocked(api.getHealth).mockResolvedValueOnce({ status: "ok" } as any);
    vi.mocked(api.getHitRate).mockResolvedValue({ hit_rate: null, decided: 0 } as any);

    renderShell();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("API Optimal")).toBeInTheDocument();

    vi.mocked(api.getHealth).mockRejectedValue(new Error("Connection refused"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(screen.getByText("API Offline")).toBeInTheDocument();
  });

  it("reacts as soon as the browser goes offline and recovers when it returns", async () => {
    mockHealthyApi();
    renderShell();
    await screen.findByText("API Optimal");

    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(screen.getByText("API Offline")).toBeInTheDocument();

    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(await screen.findByText("API Optimal")).toBeInTheDocument();
  });
});

describe("AppShell connection settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHealthyApi();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function openSettings() {
    renderShell();
    fireEvent.click(await screen.findByRole("button", { name: /Configure API Credentials/i }));
    return screen.findByRole("dialog", { name: "Connection Settings" });
  }

  it("rejects an API URL that is not http(s) and keeps the dialog open", async () => {
    await openSettings();
    fireEvent.change(screen.getByLabelText("API Base URL"), { target: { value: "localhost:8000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save & Reconnect" }));

    expect(await screen.findByText(/full URL starting with http/i)).toBeInTheDocument();
    expect(localStorage.getItem("COLMILLO_API_URL")).toBeNull();
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it("saves trimmed credentials with Enter and reconnects", async () => {
    await openSettings();
    fireEvent.change(screen.getByLabelText("API Base URL"), { target: { value: "  http://localhost:8000  " } });
    fireEvent.change(screen.getByLabelText("API Key (X-API-Key)"), { target: { value: " secret-key \n" } });
    fireEvent.submit(screen.getByRole("dialog").querySelector("form")!);

    await waitFor(() => expect(reloadPage).toHaveBeenCalledTimes(1));
    expect(localStorage.getItem("COLMILLO_API_URL")).toBe("http://localhost:8000");
    expect(localStorage.getItem("COLMILLO_API_KEY")).toBe("secret-key");
  });

  it("removes stored values that are emptied instead of saving blanks", async () => {
    localStorage.setItem("COLMILLO_API_KEY", "old-key");
    localStorage.setItem("COLMILLO_API_URL", "http://old.example");
    await openSettings();
    fireEvent.change(screen.getByLabelText("API Base URL"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("API Key (X-API-Key)"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save & Reconnect" }));

    await waitFor(() => expect(reloadPage).toHaveBeenCalled());
    expect(localStorage.getItem("COLMILLO_API_KEY")).toBeNull();
    expect(localStorage.getItem("COLMILLO_API_URL")).toBeNull();
  });

  it("masks the API key until the user reveals it", async () => {
    await openSettings();
    const keyField = screen.getByLabelText("API Key (X-API-Key)");
    expect(keyField).toHaveAttribute("type", "password");

    fireEvent.click(screen.getByRole("button", { name: "Show API key" }));
    expect(keyField).toHaveAttribute("type", "text");
    expect(screen.getByRole("button", { name: "Hide API key" })).toHaveAttribute("aria-pressed", "true");
  });

  it("tells the user when the browser refuses to store the settings", async () => {
    await openSettings();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Storage is disabled", "SecurityError");
    });
    fireEvent.change(screen.getByLabelText("API Key (X-API-Key)"), { target: { value: "secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Save & Reconnect" }));

    expect(await screen.findByText(/could not be saved/i)).toBeInTheDocument();
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it("asks for confirmation before clearing saved drafts", async () => {
    localStorage.setItem("colmillo:view-draft:generate", JSON.stringify({ version: 1, value: {} }));
    await openSettings();

    fireEvent.click(screen.getByRole("button", { name: "Clear saved drafts" }));
    expect(await screen.findByText(/cannot be undone/i)).toBeInTheDocument();
    expect(localStorage.getItem("colmillo:view-draft:generate")).not.toBeNull();
    expect(reloadPage).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Clear drafts" }));
    await waitFor(() => expect(reloadPage).toHaveBeenCalledTimes(1));
    expect(localStorage.getItem("colmillo:view-draft:generate")).toBeNull();
  });

  it("discards unsaved edits when the dialog is cancelled", async () => {
    localStorage.setItem("COLMILLO_API_URL", "http://saved.example");
    await openSettings();
    fireEvent.change(screen.getByLabelText("API Base URL"), { target: { value: "http://typed.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: /Configure API Credentials/i }));
    expect(await screen.findByLabelText("API Base URL")).toHaveValue("http://saved.example");
  });
});
