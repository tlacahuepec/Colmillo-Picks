import React from "react";
import { Box, Card, CircularProgress, LinearProgress, Typography } from "@mui/material";

/**
 * Pipeline progress for long-running jobs. The text is the accessible content; the unlabeled progress
 * indicators are purely visual, so they are hidden from assistive technology.
 */
export const ProgressBanner: React.FC<{ message: string }> = ({ message }) => (
  <Card role="status" aria-live="polite" sx={{ p: 3, bgcolor: "background.paper", border: "1px solid rgba(6, 182, 212, 0.3)" }}>
    <Box sx={{ display: "flex", alignItems: "center", gap: 2, mb: 1.5 }}>
      <CircularProgress size={24} color="primary" aria-hidden="true" />
      <Typography variant="subtitle1" component="p" sx={{ fontWeight: 700 }}>
        {message}
      </Typography>
    </Box>
    <LinearProgress aria-hidden="true" sx={{ height: 6, borderRadius: 3 }} />
  </Card>
);
