import React from "react";
import { Box, ButtonBase } from "@mui/material";

interface SelectableListProps {
  "aria-label": string;
  children: React.ReactNode;
  maxHeight?: number;
}

/** A scrollable list whose items are real buttons, so it works with a keyboard and screen readers. */
export const SelectableList: React.FC<SelectableListProps> = ({ children, maxHeight = 600, ...aria }) => (
  <Box component="ul" role="list" {...aria} sx={{ m: 0, p: 0, listStyle: "none", maxHeight, overflowY: "auto" }}>
    {children}
  </Box>
);

interface SelectableListItemProps {
  selected: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}

export const SelectableListItem: React.FC<SelectableListItemProps> = ({ selected, onSelect, children }) => (
  <Box component="li" sx={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
    <ButtonBase
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      sx={{
        display: "block",
        width: "100%",
        textAlign: "left",
        p: 1.8,
        bgcolor: selected ? "rgba(6, 182, 212, 0.12)" : "transparent",
        borderLeft: selected ? "3px solid #06B6D4" : "3px solid transparent",
        "&:hover": { bgcolor: selected ? "rgba(6, 182, 212, 0.16)" : "rgba(255,255,255,0.03)" },
      }}
    >
      {children}
    </ButtonBase>
  </Box>
);
