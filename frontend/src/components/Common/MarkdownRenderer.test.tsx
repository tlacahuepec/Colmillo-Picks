import React from "react";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MarkdownRenderer } from "./MarkdownRenderer";

describe("MarkdownRenderer", () => {
  it("renders nothing when there is no content", () => {
    const { container } = render(<MarkdownRenderer content={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("nests report headings beneath the page's level-one heading", () => {
    render(<MarkdownRenderer content={"# Match Pick Report\n\n## Top picks\n\n### Details"} />);

    expect(screen.getByRole("heading", { name: "Match Pick Report" })).toHaveAttribute("aria-level", "2");
    expect(screen.getByRole("heading", { name: "Top picks" })).toHaveAttribute("aria-level", "3");
    expect(screen.getByRole("heading", { name: "Details" })).toHaveAttribute("aria-level", "4");
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
  });

  it("opens links safely in a new tab and says so to screen readers", () => {
    render(<MarkdownRenderer content="[Odds source](https://example.com/odds)" />);

    const link = screen.getByRole("link", { name: "Odds source (opens in new tab)" });
    expect(link).toHaveAttribute("href", "https://example.com/odds");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
  });

  it("keeps wide tables and code blocks reachable by keyboard", () => {
    render(<MarkdownRenderer content={"| Player | Line |\n| --- | --- |\n| Saka | 1.5 |\n\n```\nconst wide = 1;\n```"} />);

    const tableRegion = screen.getByRole("region", { name: "Report table" });
    expect(tableRegion).toHaveAttribute("tabindex", "0");
    expect(tableRegion).toContainElement(screen.getByRole("table"));
    expect(screen.getByRole("region", { name: "Code block" })).toHaveAttribute("tabindex", "0");
  });
});
