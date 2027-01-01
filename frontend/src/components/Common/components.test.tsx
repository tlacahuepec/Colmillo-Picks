import React, { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { PageHeader } from "./PageHeader";
import { StatusRegion } from "./StatusRegion";
import { ProgressBanner } from "./ProgressBanner";
import { LoadingBlock } from "./LoadingBlock";
import { SelectableList, SelectableListItem } from "./SelectableList";
import { JsonBlock } from "./JsonBlock";
import { Activity } from "./icons";

describe("PageHeader", () => {
  it("exposes the page title as the single level-one heading", () => {
    render(<PageHeader title="Pick History" description="Recent runs" actions={<button type="button">Act</button>} />);

    expect(screen.getByRole("heading", { level: 1, name: "Pick History" })).toBeInTheDocument();
    expect(screen.getByText("Recent runs")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Act" })).toBeInTheDocument();
  });
});

describe("StatusRegion", () => {
  it("is a polite, atomic live region that stays out of the visual layout", () => {
    render(<StatusRegion message="3 matches found" />);

    const region = screen.getByRole("status");
    expect(region).toHaveTextContent("3 matches found");
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(region).toHaveAttribute("aria-atomic", "true");
  });
});

describe("ProgressBanner and LoadingBlock", () => {
  it("announce their message as a status and hide the decorative spinner from assistive technology", () => {
    render(
      <>
        <ProgressBanner message="Pick abc is running" />
        <LoadingBlock label="Loading recent slates..." />
      </>
    );

    const statuses = screen.getAllByRole("status");
    expect(statuses).toHaveLength(2);
    expect(statuses[0]).toHaveTextContent("Pick abc is running");
    expect(statuses[1]).toHaveTextContent("Loading recent slates...");
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });
});

describe("SelectableList", () => {
  function Demo({ onSelect }: { onSelect: (id: string) => void }) {
    const [selected, setSelected] = useState("a");
    return (
      <SelectableList aria-label="Past runs">
        {["a", "b"].map((id) => (
          <SelectableListItem
            key={id}
            selected={selected === id}
            onSelect={() => {
              setSelected(id);
              onSelect(id);
            }}
          >
            Run {id}
          </SelectableListItem>
        ))}
      </SelectableList>
    );
  }

  it("renders a labelled list of real buttons and marks the current item", () => {
    render(<Demo onSelect={() => {}} />);

    expect(screen.getByRole("list", { name: "Past runs" })).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Run a" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("button", { name: "Run b" })).not.toHaveAttribute("aria-current");
  });

  it("selects an item through its button so keyboard users can operate it", () => {
    const onSelect = vi.fn();
    render(<Demo onSelect={onSelect} />);

    fireEvent.click(screen.getByRole("button", { name: "Run b" }));

    expect(onSelect).toHaveBeenCalledWith("b");
    expect(screen.getByRole("button", { name: "Run b" })).toHaveAttribute("aria-current", "true");
  });
});

describe("JsonBlock", () => {
  it("renders pretty-printed JSON in a labelled, keyboard-focusable scroll region", () => {
    render(<JsonBlock label="Trace" value={{ stage: "scoring", ok: true }} />);

    const region = screen.getByRole("region", { name: "Trace" });
    expect(region).toHaveAttribute("tabindex", "0");
    expect(region).toHaveTextContent('"stage": "scoring"');
  });
});

describe("decorative icons", () => {
  it("are hidden from assistive technology unless a caller opts out", () => {
    const { container } = render(
      <>
        <Activity data-testid="hidden" />
        <Activity data-testid="shown" aria-hidden={false} aria-label="Activity" />
      </>
    );

    expect(container.querySelector('[data-testid="hidden"]')).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector('[data-testid="shown"]')).toHaveAttribute("aria-hidden", "false");
  });
});
