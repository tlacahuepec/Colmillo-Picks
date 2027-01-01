import type { SxProps, Theme } from "@mui/material/styles";

/** Hides content visually while keeping it available to screen readers. Typed as a plain object so it can be spread. */
export const visuallyHidden = {
  border: 0,
  clip: "rect(0 0 0 0)",
  height: "1px",
  margin: "-1px",
  overflow: "hidden",
  padding: 0,
  position: "absolute",
  whiteSpace: "nowrap",
  width: "1px",
} as const satisfies SxProps<Theme>;
