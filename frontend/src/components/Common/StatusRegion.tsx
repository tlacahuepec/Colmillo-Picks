import React from "react";
import { Box } from "@mui/material";
import { visuallyHidden } from "./visuallyHidden";

/**
 * Announces asynchronous results (WCAG 4.1.3) without moving focus or changing the layout.
 * Keep it mounted so the screen reader observes the text change.
 */
export const StatusRegion: React.FC<{ message: string }> = ({ message }) => (
  <Box role="status" aria-live="polite" aria-atomic="true" sx={visuallyHidden}>
    {message}
  </Box>
);
