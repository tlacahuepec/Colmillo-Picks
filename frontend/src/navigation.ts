/** The application's top-level screens, shared by the router and the navigation bar. */
export const NAV_ITEMS = [
  { value: "generate", label: "Generate Pick" },
  { value: "history", label: "Pick History & Grading" },
  { value: "slate", label: "Best Today Slate" },
  { value: "grounding", label: "Grounding Audit" },
  { value: "diagnostics", label: "Diagnostics Hub" },
  { value: "catalog", label: "Catalog Explorer" },
] as const;

export type TabType = (typeof NAV_ITEMS)[number]["value"];

export const DEFAULT_TAB: TabType = "generate";

export function isTab(value: string): value is TabType {
  return NAV_ITEMS.some((item) => item.value === value);
}

export interface AppLocation {
  tab: TabType;
  operationId?: string;
}

/** Parses `#tab` or `#tab?operation=<id>`; anything unrecognized opens the default tab. */
export function parseLocationHash(hash: string): AppLocation {
  const [tab, query = ""] = hash.replace(/^#/, "").split("?");
  return {
    tab: isTab(tab) ? tab : DEFAULT_TAB,
    operationId: new URLSearchParams(query).get("operation") || undefined,
  };
}
