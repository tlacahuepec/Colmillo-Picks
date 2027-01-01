import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ErrorBoundary, isChunkLoadError } from "./ErrorBoundary";
import { reloadPage } from "../../utils/browser";

vi.mock("../../utils/browser", () => ({ reloadPage: vi.fn() }));

function Bomb({ explode, message = "Cannot read properties of undefined" }: { explode: boolean; message?: string }) {
  if (explode) throw new Error(message);
  return <p>Page content</p>;
}

describe("ErrorBoundary", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.mocked(reloadPage).mockClear();
  });

  it("renders its children when nothing fails", () => {
    render(
      <ErrorBoundary>
        <Bomb explode={false} />
      </ErrorBoundary>
    );
    expect(screen.getByText("Page content")).toBeInTheDocument();
  });

  it("contains a render failure and announces it as an alert", () => {
    render(
      <div>
        <p>App shell</p>
        <ErrorBoundary label="Generate Pick">
          <Bomb explode />
        </ErrorBoundary>
      </div>
    );

    expect(screen.getByText("App shell")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Generate Pick ran into a problem");
    expect(screen.getByText("Cannot read properties of undefined")).toBeInTheDocument();
  });

  it("lets the user retry once the cause is gone", () => {
    let explode = true;
    const Flaky = () => <Bomb explode={explode} />;
    render(
      <ErrorBoundary>
        <Flaky />
      </ErrorBoundary>
    );

    explode = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(screen.getByText("Page content")).toBeInTheDocument();
  });

  it("clears a displayed error when a reset key changes, e.g. the user opens another page", () => {
    const { rerender } = render(
      <ErrorBoundary resetKeys={["generate"]}>
        <Bomb explode />
      </ErrorBoundary>
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();

    rerender(
      <ErrorBoundary resetKeys={["history"]}>
        <Bomb explode={false} />
      </ErrorBoundary>
    );

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Page content")).toBeInTheDocument();
  });

  it("reports the error to the supplied handler", () => {
    const onError = vi.fn();
    render(
      <ErrorBoundary onError={onError}>
        <Bomb explode />
      </ErrorBoundary>
    );

    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "Cannot read properties of undefined" }), expect.anything());
  });

  it("asks for a reload instead of a retry when a code chunk is missing after a deployment", () => {
    render(
      <ErrorBoundary>
        <Bomb explode message="Failed to fetch dynamically imported module: /assets/HistoryPage-abc123.js" />
      </ErrorBoundary>
    );

    expect(screen.getByRole("alert")).toHaveTextContent("new version");
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reload page" }));
    expect(reloadPage).toHaveBeenCalledTimes(1);
  });
});

describe("isChunkLoadError", () => {
  it("recognizes the failure messages browsers use for missing lazy-loaded modules", () => {
    expect(isChunkLoadError(new Error("Failed to fetch dynamically imported module: /x.js"))).toBe(true);
    expect(isChunkLoadError(new Error("error loading dynamically imported module"))).toBe(true);
    expect(isChunkLoadError(new Error("Importing a module script failed."))).toBe(true);
    expect(isChunkLoadError(new Error("Loading chunk 12 failed."))).toBe(true);
  });

  it("does not mistake ordinary errors for deployment problems", () => {
    expect(isChunkLoadError(new Error("Cannot read properties of undefined"))).toBe(false);
    expect(isChunkLoadError("Failed to fetch dynamically imported module")).toBe(false);
  });
});
