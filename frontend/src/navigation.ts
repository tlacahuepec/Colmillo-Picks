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
