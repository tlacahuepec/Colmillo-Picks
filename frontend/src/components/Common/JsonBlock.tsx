import React from "react";
import { Box } from "@mui/material";

interface JsonBlockProps {
  label: string;
  value: unknown;
}

/** Wide JSON must scroll; a focusable region lets keyboard users scroll it too. */
export const JsonBlock: React.FC<JsonBlockProps> = ({ label, value }) => (
  <Box role="region" aria-label={label} tabIndex={0} sx={{ bgcolor: "#070B14", p: 2, borderRadius: "6px", overflowX: "auto" }}>
    <pre style={{ margin: 0, fontFamily: "monospace", fontSize: "0.8rem", color: "#E2E8F0" }}>
      {JSON.stringify(value, null, 2)}
    </pre>
  </Box>
);
