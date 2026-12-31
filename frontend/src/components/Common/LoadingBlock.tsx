import React from "react";
import { Box, CircularProgress, Typography } from "@mui/material";

interface LoadingBlockProps {
  label: string;
  size?: number;
  /** Vertical padding scale; the compact variant suits list rails. */
  padding?: number;
}

/** A centered loading state with a visible, announced label instead of a bare spinner. */
export const LoadingBlock: React.FC<LoadingBlockProps> = ({ label, size = 28, padding = 4 }) => (
  <Box role="status" sx={{ p: padding, textAlign: "center" }}>
    <CircularProgress size={size} aria-hidden="true" />
    <Typography variant="body2" sx={{ color: "text.secondary", mt: 1.5 }}>
      {label}
    </Typography>
  </Box>
);
