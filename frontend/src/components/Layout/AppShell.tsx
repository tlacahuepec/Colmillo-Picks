import React, { useState, useEffect, useRef } from "react";
import { Box, AppBar, Toolbar, Typography, Tabs, Tab, Chip, IconButton, Tooltip, CircularProgress } from "@mui/material";
import type { LucideProps } from "lucide-react";
import { Sparkles, Target, History, Activity, Database, Search, Settings, ShieldCheck, Key, WifiOff } from "../Common/icons";
import { visuallyHidden } from "../Common/visuallyHidden";
import { api } from "../../api/client";
import { isAuthError } from "../../api/errors";
import { NAV_ITEMS, type TabType } from "../../navigation";
import { formatPercent } from "../../utils/format";
import { SettingsDialog } from "./SettingsDialog";

const HEALTH_CHECK_INTERVAL_MS = 60_000;
const MAIN_CONTENT_ID = "main-content";
const TABPANEL_ID = "main-tabpanel";

const NAV_ICONS: Record<TabType, React.FC<LucideProps>> = {
  generate: Target,
  history: History,
  slate: Sparkles,
  grounding: Search,
  diagnostics: Activity,
  catalog: Database,
};

type ApiStatus = "checking" | "online" | "offline" | "unauthorized";

const STATUS_PRESENTATION: Record<ApiStatus, { label: string; color: string; border: string; background: string }> = {
  checking: { label: "Checking API…", color: "text.secondary", border: "rgba(148, 163, 184, 0.4)", background: "rgba(148, 163, 184, 0.08)" },
  online: { label: "API Optimal", color: "success.main", border: "rgba(16, 185, 129, 0.4)", background: "rgba(16, 185, 129, 0.08)" },
  offline: { label: "API Offline", color: "error.main", border: "rgba(244, 63, 94, 0.4)", background: "rgba(244, 63, 94, 0.08)" },
  unauthorized: { label: "API key rejected", color: "warning.main", border: "rgba(245, 158, 11, 0.4)", background: "rgba(245, 158, 11, 0.08)" },
};

const STATUS_ICONS: Record<ApiStatus, React.ReactElement> = {
  checking: <CircularProgress size={12} color="inherit" aria-hidden="true" />,
  online: <ShieldCheck size={14} />,
  offline: <WifiOff size={14} />,
  unauthorized: <Key size={14} />,
};

/** The status is announced politely when it changes; a rejected key becomes a shortcut to the settings. */
const ApiStatusChip: React.FC<{ status: ApiStatus; onOpenSettings: () => void }> = ({ status, onOpenSettings }) => {
  const presentation = STATUS_PRESENTATION[status];
  return (
    <Box role="status">
      <Chip
        icon={STATUS_ICONS[status]}
        label={presentation.label}
        size="small"
        variant="outlined"
        onClick={status === "unauthorized" ? onOpenSettings : undefined}
        sx={{
          borderColor: presentation.border,
          color: presentation.color,
          bgcolor: presentation.background,
          fontSize: "0.75rem",
          fontFamily: "monospace",
          "& .MuiChip-icon": { color: "inherit" },
        }}
      />
    </Box>
  );
};

interface AppShellProps {
  currentTab: string;
  onTabChange: (newTab: string) => void;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({ currentTab, onTabChange, children }) => {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [healthy, setHealthy] = useState<boolean | null>(null);
  const [authRejected, setAuthRejected] = useState(false);
  const [hitRate, setHitRate] = useState<number | null>(null);
  const mainRef = useRef<HTMLElement>(null);

  // The health endpoint is cheap and needs no credentials, so it is re-checked regularly and whenever
  // the browser's connectivity changes; otherwise a dropped connection would never show up here.
  useEffect(() => {
    let cancelled = false;
    const check = () => {
      api.getHealth().then(
        () => !cancelled && setHealthy(true),
        () => !cancelled && setHealthy(false)
      );
    };
    const markOffline = () => setHealthy(false);

    check();
    const timer = window.setInterval(check, HEALTH_CHECK_INTERVAL_MS);
    window.addEventListener("online", check);
    window.addEventListener("offline", markOffline);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("online", check);
      window.removeEventListener("offline", markOffline);
    };
  }, []);

  // Refreshed on navigation so a grade recorded on another page is reflected here.
  useEffect(() => {
    let cancelled = false;
    api.getHitRate().then(
      (res) => {
        if (cancelled) return;
        setAuthRejected(false);
        setHitRate(typeof res.hit_rate === "number" ? res.hit_rate : null);
      },
      (error) => {
        if (cancelled) return;
        setHitRate(null);
        setAuthRejected(isAuthError(error));
      }
    );
    return () => {
      cancelled = true;
    };
  }, [currentTab]);

  const status: ApiStatus = healthy === null ? "checking" : !healthy ? "offline" : authRejected ? "unauthorized" : "online";

  // A real hash link would trigger the hash router, so the skip link only moves focus.
  const skipToMain = (event: React.MouseEvent) => {
    event.preventDefault();
    mainRef.current?.focus();
  };

  return (
    <Box sx={{ display: "flex", flexDirection: "column", minHeight: "100vh", bgcolor: "background.default" }}>
      <Box
        component="a"
        href={`#${MAIN_CONTENT_ID}`}
        onClick={skipToMain}
        sx={{
          ...visuallyHidden,
          "&:focus": {
            position: "fixed",
            top: 8,
            left: 8,
            zIndex: (theme) => theme.zIndex.tooltip + 1,
            width: "auto",
            height: "auto",
            margin: 0,
            clip: "auto",
            overflow: "visible",
            px: 2,
            py: 1,
            borderRadius: 1,
            bgcolor: "primary.main",
            color: "primary.contrastText",
            fontWeight: 700,
            textDecoration: "none",
          },
        }}
      >
        Skip to main content
      </Box>
      <AppBar position="sticky" elevation={0} sx={{ bgcolor: "background.paper", borderBottom: "1px solid", borderColor: "divider" }}>
        <Toolbar sx={{ flexWrap: "wrap", gap: { xs: 1, md: 2 }, py: 0.5, px: { xs: 2, md: 3 } }}>
          {/* Brand */}
          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, minWidth: 0 }}>
            <Box
              aria-hidden="true"
              sx={{
                width: 38,
                height: 38,
                flexShrink: 0,
                borderRadius: "10px",
                background: "linear-gradient(135deg, #06B6D4, #3B82F6)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "1.2rem",
                boxShadow: "0 0 15px rgba(6, 182, 212, 0.4)",
              }}
            >
              🐺
            </Box>
            <Box>
              <Typography variant="h6" component="div" sx={{ fontWeight: 800, lineHeight: 1.1, letterSpacing: "-0.02em" }}>
                Colmillo<span style={{ color: "#06B6D4" }}>Picks</span>
              </Typography>
              <Typography
                variant="caption"
                sx={{ display: { xs: "none", sm: "block" }, color: "text.disabled", letterSpacing: "0.05em", textTransform: "uppercase", fontSize: "0.68rem" }}
              >
                Sports Intelligence v0.9.0
              </Typography>
            </Box>
          </Box>

          {/* The six screens sit on their own scrollable row until the window is wide enough for one line. */}
          <Box
            sx={{
              order: { xs: 3, xl: 0 },
              flex: { xs: "1 0 100%", xl: "1 1 auto" },
              minWidth: 0,
              borderTop: { xs: "1px solid", xl: "none" },
              borderColor: "divider",
            }}
          >
            <Tabs
              value={currentTab}
              onChange={(_, val) => onTabChange(val)}
              variant="scrollable"
              scrollButtons="auto"
              allowScrollButtonsMobile
              textColor="primary"
              indicatorColor="primary"
              aria-label="Colmillo-Picks sections"
              sx={{
                minHeight: 48,
                "& .MuiTab-root": {
                  minHeight: 48,
                  px: 2,
                  fontSize: "0.875rem",
                  fontWeight: 600,
                  color: "text.secondary",
                  "&.Mui-selected": { color: "primary.main" },
                },
              }}
            >
              {NAV_ITEMS.map(({ value, label }) => {
                const Icon = NAV_ICONS[value];
                return (
                  <Tab
                    key={value}
                    id={`tab-${value}`}
                    value={value}
                    label={label}
                    icon={<Icon size={16} />}
                    iconPosition="start"
                    aria-controls={value === currentTab ? TABPANEL_ID : undefined}
                  />
                );
              })}
            </Tabs>
          </Box>

          {/* Quick Telemetry & Settings */}
          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, ml: "auto" }}>
            <ApiStatusChip status={status} onOpenSettings={() => setSettingsOpen(true)} />
            <Chip
              label={hitRate !== null ? `${formatPercent(hitRate, 1)} Win Rate` : "No graded picks"}
              size="small"
              sx={{
                display: { xs: "none", md: "inline-flex" },
                bgcolor: "rgba(6, 182, 212, 0.1)",
                color: "primary.main",
                fontWeight: 700,
                fontFamily: "monospace",
              }}
            />
            <Tooltip title="Configure API Credentials">
              <IconButton onClick={() => setSettingsOpen(true)} sx={{ color: "text.secondary", "&:hover": { color: "text.primary" } }}>
                <Settings size={20} />
              </IconButton>
            </Tooltip>
          </Box>
        </Toolbar>
      </AppBar>

      <Box
        component="main"
        id={MAIN_CONTENT_ID}
        ref={mainRef}
        tabIndex={-1}
        sx={{ flex: 1, py: 3, px: { xs: 2, md: 3 }, maxWidth: 1600, width: "100%", mx: "auto", outline: "none" }}
      >
        <div role="tabpanel" id={TABPANEL_ID} aria-labelledby={`tab-${currentTab}`}>
          {children}
        </div>
      </Box>

      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </Box>
  );
};
