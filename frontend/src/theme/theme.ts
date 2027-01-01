import { createTheme } from "@mui/material/styles";

/** Page backgrounds, exported so contrast tests cover every surface text can sit on. */
export const surfaceColors = {
  canvas: "#070B14",
  panel: "#0D1322",
  card: "#131B2E",
} as const;

/** Keyboard focus ring; 9:1 against the canvas, well above the 3:1 non-text minimum. */
const FOCUS_RING_COLOR = "#38BDF8";

export const darkTheme = createTheme({
  palette: {
    mode: "dark",
    // Choose black or white text per color at the AA body-text ratio; MUI's default (3:1) is too permissive.
    contrastThreshold: 4.5,
    background: {
      default: surfaceColors.canvas,
      paper: surfaceColors.panel,
    },
    primary: {
      main: "#06B6D4", // Cyan
      light: "#38BDF8",
      dark: "#0891B2",
      // White on cyan is 2.4:1; dark navy is 7.9:1 on the cyan end and 5.2:1 on the blue end of the gradient.
      contrastText: "#04111F",
    },
    secondary: {
      main: "#3B82F6", // Blue
      light: "#60A5FA",
      dark: "#2563EB",
    },
    success: {
      main: "#10B981", // Emerald green for EV+
      light: "#34D399",
      dark: "#059669",
    },
    warning: {
      main: "#F59E0B", // Amber for caution
      light: "#FBBF24",
      dark: "#D97706",
    },
    error: {
      main: "#F43F5E", // Rose red for high risk
      light: "#FB7185",
      dark: "#E11D48",
    },
    divider: "#1E293B",
    text: {
      primary: "#F8FAFC",
      secondary: "#94A3B8",
      // Used for real captions and empty-state copy, so it must meet 4.5:1 on panels and cards (#64748B did not).
      disabled: "#7A8AA3",
    },
  },
  typography: {
    fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
    h1: { fontWeight: 800, letterSpacing: "-0.03em" },
    h2: { fontWeight: 800, letterSpacing: "-0.025em" },
    h3: { fontWeight: 700, letterSpacing: "-0.02em" },
    h4: { fontWeight: 700, letterSpacing: "-0.015em" },
    h5: { fontWeight: 700 },
    h6: { fontWeight: 600 },
    subtitle1: { color: "#94A3B8" },
    subtitle2: { color: "#94A3B8", fontWeight: 500 },
    body1: { fontSize: "0.925rem", lineHeight: 1.6 },
    body2: { fontSize: "0.85rem", color: "#94A3B8" },
    button: { textTransform: "none", fontWeight: 600 },
  },
  shape: {
    borderRadius: 10,
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        // Keeps keyboard-focused content clear of the sticky header.
        html: { scrollPaddingTop: 120 },
        "@media (prefers-reduced-motion: reduce)": {
          "*, *::before, *::after": {
            transitionDuration: "0.01ms !important",
            scrollBehavior: "auto !important",
          },
        },
      },
    },
    MuiButtonBase: {
      styleOverrides: {
        root: {
          "&.Mui-focusVisible": {
            outline: `2px solid ${FOCUS_RING_COLOR}`,
            outlineOffset: 2,
          },
        },
      },
    },
    // These sit inside clipping containers, so the ring is drawn inward.
    MuiTab: {
      styleOverrides: { root: { "&.Mui-focusVisible": { outlineOffset: -2 } } },
    },
    MuiAccordionSummary: {
      styleOverrides: { root: { "&.Mui-focusVisible": { outlineOffset: -2 } } },
    },
    MuiCard: {
      styleOverrides: {
        root: {
          backgroundColor: surfaceColors.card,
          backgroundImage: "none",
          border: "1px solid #1E293B",
          borderRadius: 12,
          transition: "all 0.2s ease",
          "&:hover": {
            borderColor: "rgba(6, 182, 212, 0.4)",
            boxShadow: "0 8px 24px -4px rgba(0, 0, 0, 0.5), 0 0 12px rgba(6, 182, 212, 0.15)",
          },
        },
      },
    },
    MuiPaper: {
      styleOverrides: {
        root: {
          backgroundImage: "none",
          border: "1px solid #1E293B",
        },
      },
    },
    MuiButton: {
      styleOverrides: {
        root: {
          borderRadius: 8,
          fontWeight: 600,
          padding: "8px 16px",
        },
        // Gradients derive from the palette so the contrast test covers every color the label can sit on.
        // Hover lightens (not darkens) so the dark label keeps its contrast.
        containedPrimary: ({ theme }) => ({
          background: `linear-gradient(135deg, ${theme.palette.primary.main}, ${theme.palette.secondary.main})`,
          boxShadow: "0 2px 10px rgba(6, 182, 212, 0.3)",
          "&:hover": {
            background: `linear-gradient(135deg, ${theme.palette.primary.light}, ${theme.palette.secondary.light})`,
            boxShadow: "0 4px 15px rgba(6, 182, 212, 0.4)",
          },
          "&.Mui-disabled": {
            background: theme.palette.action.disabledBackground,
            boxShadow: "none",
          },
        }),
      },
    },
    MuiChip: {
      styleOverrides: {
        root: {
          fontWeight: 600,
          borderRadius: 6,
        },
      },
    },
    MuiTextField: {
      styleOverrides: {
        root: {
          "& .MuiOutlinedInput-root": {
            backgroundColor: surfaceColors.panel,
            "& fieldset": { borderColor: "#1E293B" },
            "&:hover fieldset": { borderColor: "#334155" },
            "&.Mui-focused fieldset": { borderColor: "#06B6D4" },
          },
        },
      },
    },
  },
});
