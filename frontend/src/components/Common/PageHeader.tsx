import React from "react";
import { Box, Typography } from "@mui/material";

interface PageHeaderProps {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}

/** Every page starts with exactly one level-one heading so screen reader users can orient themselves. */
export const PageHeader: React.FC<PageHeaderProps> = ({ title, description, actions }) => (
  <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 2 }}>
    <Box>
      <Typography
        variant="h4"
        component="h1"
        sx={{ fontWeight: 800, letterSpacing: "-0.02em", color: "#FFF", fontSize: { xs: "1.6rem", sm: "2.125rem" } }}
      >
        {title}
      </Typography>
      {description && (
        <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
          {description}
        </Typography>
      )}
    </Box>
    {actions}
  </Box>
);
