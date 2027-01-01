import { describe, expect, it } from "vitest";
import { DEFAULT_TAB, NAV_ITEMS, isTab, parseLocationHash } from "./navigation";

describe("parseLocationHash", () => {
  it("opens the default tab when the hash is empty or unknown", () => {
    expect(parseLocationHash("")).toEqual({ tab: DEFAULT_TAB, operationId: undefined });
    expect(parseLocationHash("#")).toEqual({ tab: DEFAULT_TAB, operationId: undefined });
    expect(parseLocationHash("#not-a-page")).toEqual({ tab: DEFAULT_TAB, operationId: undefined });
    expect(parseLocationHash("#main-content")).toEqual({ tab: DEFAULT_TAB, operationId: undefined });
  });

  it("selects each known tab", () => {
    for (const { value } of NAV_ITEMS) {
      expect(parseLocationHash(`#${value}`).tab).toBe(value);
    }
  });

  it("extracts a URL-encoded diagnostic operation id", () => {
    expect(parseLocationHash("#diagnostics?operation=op%2F123%20x")).toEqual({
      tab: "diagnostics",
      operationId: "op/123 x",
    });
  });

  it("treats an empty operation parameter as absent", () => {
    expect(parseLocationHash("#diagnostics?operation=").operationId).toBeUndefined();
  });

  it("ignores extra query separators", () => {
    expect(parseLocationHash("#diagnostics?operation=abc?junk=1")).toEqual({ tab: "diagnostics", operationId: "abc" });
  });
});

describe("isTab", () => {
  it("accepts only known tab values", () => {
    expect(isTab("history")).toBe(true);
    expect(isTab("History")).toBe(false);
    expect(isTab("")).toBe(false);
  });
});
