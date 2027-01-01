import React, { useState, useEffect, useRef } from "react";
import {
  Box,
  Grid,
  Card,
  Typography,
  Button,
  ButtonBase,
  Chip,
  TextField,
  Select,
  MenuItem,
  FormControl,
  InputLabel,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  CircularProgress,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Alert,
} from "@mui/material";
import {
  Activity,
  Download,
  Key,
  CheckCircle2,
  RotateCcw,
} from "../components/Common/icons";
import { api } from "../api/client";
import { DiagnosticCompleteness, DiagnosticEvent, DiagnosticOperation } from "../api/types";
import { JsonBlock } from "../components/Common/JsonBlock";
import { PageHeader } from "../components/Common/PageHeader";
import { isRecord, loadPageDraft, savePageDraft } from "../state/pageDrafts";
import { formatDateTime, formatDuration, formatTime } from "../utils/format";
import { saveBlob } from "../utils/download";

export function getNextAction(operation: DiagnosticOperation): string {
  const code = (operation.metadata || {}).error_code;
  const actions: Record<string, string> = {
    timeout: "Try again later. If it repeats, download the report so the provider timing can be checked.",
    rate_limited: "Wait before trying again; the provider is limiting requests.",
    configuration_error: "Ask the app administrator to check the provider configuration and include this report.",
    invalid_output: "Try once more. If validation keeps failing, download the report for investigation.",
    missing_citations: "Verified sources were unavailable. Try again when more matchup information is published.",
    fixture_not_found: "Check the teams and match date, then try again.",
    storage_error: "Check History before submitting again, and share this report with the administrator.",
  };
  if (code && actions[code]) {
    return actions[code];
  }
  const outcomeActions: Record<string, string> = {
    running: "Refresh to check progress. Avoid submitting the same query again while it is running.",
    queued: "The operation is waiting for a worker. Refresh to check progress.",
    success: "No action is needed. You can download a report to keep a record.",
    no_picks: "No verified picks qualified. Check the match date or try later when more data is available.",
    partial: "Review the available results and failed stages before deciding whether to retry.",
  };
  return outcomeActions[operation.outcome] || "Download the diagnostic ZIP and include it when reporting this problem.";
}

export function getCompletenessText(value: any): string {
  if (typeof value === "boolean") {
    return value ? "Complete" : "Partial — some diagnostic records are missing.";
  }
  if (value && typeof value === "object") {
    if (value.truncated || value.has_more) {
      return "Partial — more events exist than this view includes. Download the report for a larger snapshot.";
    }
    const status = value.status;
    const explanations: Record<string, string> = {
      possibly_incomplete: "Some diagnostic events may be missing because collection dropped events.",
      interrupted: "The recording process stopped; the job's final outcome is unconfirmed.",
      expired: "Detailed events expired; the retained summary may still be available.",
      pruned: "Some events were removed to stay within the storage budget.",
      truncated: "This operation reached the event limit; some details were omitted.",
      legacy_summary_only: "Only the saved result is available; detailed diagnostics were not recorded.",
    };
    if (status && explanations[status]) return explanations[status];
    if (typeof value.complete === "boolean") return getCompletenessText(value.complete);
    if (value.retention_may_apply) return "Snapshot of retained events; older records may be unavailable.";
    return value.status || "Completeness details are available in the report.";
  }
  return "Completeness was not reported.";
}

export function operationTitle(operation: DiagnosticOperation): string {
  const home = operation.home_team?.trim();
  const away = operation.away_team?.trim();
  if (home && away) return `${home} vs ${away}`;
  const sport = operation.sport?.toUpperCase() || "Operation";
  return `${sport} run · ${operation.operation_id.slice(0, 8)}`;
}

export function diagnosticEventTime(event: DiagnosticEvent): string | undefined {
  return event.ts || event.timestamp;
}

function summaryText(operation: DiagnosticOperation): string {
  if (operation.summary) return operation.summary;
  return operation.outcome === "success"
    ? "The operation completed without a saved summary."
    : "No summary was recorded for this operation.";
}

interface DiagnosticsPageProps {
  initialOperationId?: string;
}

type DiagnosticsDraft = { operationQuery: string; sportFilter: string; outcomeFilter: string; serviceFilter: string; selectedOperationId: string | null };
const defaultDiagnosticsDraft = (): DiagnosticsDraft => ({ operationQuery: "", sportFilter: "all", outcomeFilter: "", serviceFilter: "", selectedOperationId: null });
const isDiagnosticsDraft = (value: unknown): value is DiagnosticsDraft => isRecord(value) && typeof value.operationQuery === "string" && typeof value.sportFilter === "string" && typeof value.outcomeFilter === "string" && typeof value.serviceFilter === "string" && (typeof value.selectedOperationId === "string" || value.selectedOperationId === null);

export const DiagnosticsPage: React.FC<DiagnosticsPageProps> = ({ initialOperationId }) => {
  const [initialDraft] = useState(() => loadPageDraft("diagnostics", defaultDiagnosticsDraft(), isDiagnosticsDraft));
  const [operationQuery, setOperationQuery] = useState<string>(initialOperationId || initialDraft.operationQuery);
  const [sportFilter, setSportFilter] = useState<string>(initialDraft.sportFilter);
  const [outcomeFilter, setOutcomeFilter] = useState<string>(initialDraft.outcomeFilter);
  const [serviceFilter, setServiceFilter] = useState<string>(initialDraft.serviceFilter);
  const [operations, setOperations] = useState<DiagnosticOperation[]>([]);
  const [operationsHasMore, setOperationsHasMore] = useState(false);
  const [selectedOp, setSelectedOp] = useState<DiagnosticOperation | null>(null);
  const [selectedOperationId, setSelectedOperationId] = useState<string | null>(initialOperationId || initialDraft.selectedOperationId);
  const [selectedCompleteness, setSelectedCompleteness] = useState<DiagnosticCompleteness | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [childOperations, setChildOperations] = useState<DiagnosticOperation[]>([]);
  const [childrenHasMore, setChildrenHasMore] = useState(false);
  const [eventsHasMore, setEventsHasMore] = useState(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [diagHealth, setDiagHealth] = useState<any>(null);
  const [adminOpen, setAdminOpen] = useState<boolean>(false);
  const [adminKey, setAdminKey] = useState<string>("");
  const [isAdminUnlocked, setIsAdminUnlocked] = useState<boolean>(false);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<boolean>(false);
  const [downloadNotice, setDownloadNotice] = useState<{ severity: "info" | "error"; message: string } | null>(null);
  const detailRequestRef = useRef(0);
  const listRequestRef = useRef(0);

  useEffect(() => {
    savePageDraft("diagnostics", { operationQuery, sportFilter, outcomeFilter, serviceFilter, selectedOperationId });
  }, [operationQuery, sportFilter, outcomeFilter, serviceFilter, selectedOperationId]);

  useEffect(() => {
    if (initialOperationId) {
      setOperationQuery(initialOperationId);
      loadDiagnostics(initialOperationId);
    }
  }, [initialOperationId]);

  useEffect(() => {
    loadDiagnostics();
  }, [sportFilter, outcomeFilter, serviceFilter]);

  useEffect(() => {
    api.getDiagnosticHealth()
      .then((h) => setDiagHealth(h))
      .catch(() => setDiagHealth(null));
  }, []);

  const handleSelectOp = async (op: DiagnosticOperation) => {
    const requestId = detailRequestRef.current + 1;
    detailRequestRef.current = requestId;
    setSelectedOp(op);
    setSelectedOperationId(op.operation_id);
    setSelectedCompleteness(null);
    setDetailError(null);
    setLoadMoreError(null);
    setDownloadNotice(null);
    setChildOperations([]);
    setChildrenHasMore(false);
    setEventsHasMore(false);
    try {
      const detail = await api.getDiagnosticDetail(op.operation_id);
      if (detailRequestRef.current !== requestId) return;
      if (detail) {
        if (detail.completeness) {
          setSelectedCompleteness(detail.completeness);
          setEventsHasMore(Boolean(detail.completeness?.has_more));
        }
        if (detail.operation) {
          setSelectedOp({
            ...detail.operation,
            events: detail.events || detail.operation.events || [],
          });
        }
        try {
          const children = await api.listDiagnostics({ parent_operation_id: op.operation_id, limit: 20 });
          if (detailRequestRef.current === requestId) {
            setChildOperations(children.items || []);
            setChildrenHasMore(Boolean(children.has_more));
          }
        } catch {
          // The selected operation remains useful even when its child index is unavailable.
        }
      }
    } catch (err: any) {
      if (detailRequestRef.current !== requestId) return;
      setDetailError(err?.message || "Failed to load diagnostic detail. Retry to refresh this operation.");
    }
  };

  const loadDiagnostics = async (overrideQuery?: string, offset = 0) => {
    // Filters can change faster than the API answers; only the newest request may update the table.
    const requestId = ++listRequestRef.current;
    setLoading(true);
    setError(null);
    const queryToUse = overrideQuery !== undefined ? overrideQuery : operationQuery;
    try {
      const res = await api.listDiagnostics({
        sport: sportFilter !== "all" ? sportFilter : undefined,
        outcome: outcomeFilter || undefined,
        service: serviceFilter || undefined,
        operation_id: queryToUse || undefined,
        limit: 20,
        offset,
      });
      if (listRequestRef.current !== requestId) return;
      const items = res.items || [];
      setOperations((previous) => offset === 0 ? items : [...previous, ...items]);
      setOperationsHasMore(Boolean(res.has_more));
      if (items.length > 0 && offset === 0) {
        handleSelectOp(items.find((item) => item.operation_id === selectedOperationId) || items[0]);
      } else if (offset === 0) {
        setSelectedOp(null);
        setSelectedCompleteness(null);
        setDetailError(null);
        setChildOperations([]);
        setChildrenHasMore(false);
        setEventsHasMore(false);
      }
    } catch (err: any) {
      if (listRequestRef.current !== requestId) return;
      setError(err.message || "Failed to load diagnostic telemetry");
      setOperations([]);
      setSelectedOp(null);
    } finally {
      if (listRequestRef.current === requestId) setLoading(false);
    }
  };

  const loadMoreOperations = () => {
    void loadDiagnostics(undefined, operations.length);
  };

  const openChildOperation = (operation: DiagnosticOperation) => {
    window.location.hash = `diagnostics?operation=${encodeURIComponent(operation.operation_id)}`;
    void handleSelectOp(operation);
  };

  const loadMoreChildren = async () => {
    if (!selectedOp) return;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const children = await api.listDiagnostics({
        parent_operation_id: selectedOp.operation_id,
        limit: 20,
        offset: childOperations.length,
      });
      setChildOperations((previous) => [...previous, ...(children.items || [])]);
      setChildrenHasMore(Boolean(children.has_more));
    } catch (err: any) {
      setLoadMoreError(`Could not load more child operations: ${err?.message || "unknown error"}`);
    } finally {
      setLoadingMore(false);
    }
  };

  const loadMoreEvents = async () => {
    if (!selectedOp) return;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const events = await api.getDiagnosticEvents(selectedOp.operation_id, {
        limit: 100,
        offset: selectedOp.events?.length || 0,
      });
      setSelectedOp((previous) => previous && previous.operation_id === selectedOp.operation_id
        ? { ...previous, events: [...(previous.events || []), ...(events.items || [])] }
        : previous);
      setSelectedCompleteness(events.completeness);
      setEventsHasMore(Boolean(events.completeness?.has_more));
    } catch (err: any) {
      setLoadMoreError(`Could not load more events: ${err?.message || "unknown error"}`);
    } finally {
      setLoadingMore(false);
    }
  };

  const handleDownloadReport = async () => {
    setDownloading(true);
    setDownloadNotice(null);
    try {
      if (selectedOp?.operation_id) {
        try {
          saveBlob(await api.exportDiagnostic(selectedOp.operation_id), `diagnostic-${selectedOp.operation_id}.zip`);
          return;
        } catch {
          // Fall back to the JSON summary below, and tell the user that is what they received.
        }
      }
      const json = JSON.stringify(selectedOp || operations, null, 2);
      saveBlob(new Blob([json], { type: "application/json" }), `sanitized-diagnostic-report-${selectedOp?.operation_id || "full"}.json`);
      setDownloadNotice({ severity: "info", message: "The ZIP export was unavailable, so a JSON summary was downloaded instead." });
    } catch {
      setDownloadNotice({ severity: "error", message: "The report could not be downloaded. Please try again." });
    } finally {
      setDownloading(false);
    }
  };

  const handleAdminUnlock = (event: React.FormEvent) => {
    event.preventDefault();
    if (adminKey) {
      setIsAdminUnlocked(true);
      setAdminOpen(false);
    }
  };

  const avgLatency = operations.length > 0
    ? Math.round(operations.reduce((acc, o) => acc + (o.duration_ms || 0), 0) / operations.length)
    : null;

  const healthStatusLabel = diagHealth?.status === "ok" || diagHealth?.available || diagHealth?.healthy
    ? "Healthy"
    : diagHealth
    ? "Degraded"
    : "—";

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 3 }}>
      <PageHeader
        title="Diagnostics Hub"
        description="Live observability and telemetry across pipeline runs, catalog leases, and worker executions."
      />

      {/* Top Controls Bar */}
      <Card sx={{ p: 2.5, bgcolor: "background.paper" }}>
        <Grid container spacing={2} alignItems="center">
          <Grid item xs={12} md={4}>
            <TextField
              size="small"
              fullWidth
              placeholder="Search by Operation ID / Pick ID / Slate ID..."
              value={operationQuery}
              onChange={(e) => setOperationQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && loadDiagnostics()}
              slotProps={{ htmlInput: { "aria-label": "Search by Operation ID, Pick ID or Slate ID" } }}
            />
          </Grid>
          <Grid item xs={12} sm={6} md={2}>
            <FormControl fullWidth size="small">
              <InputLabel id="diagnostics-sport-label">Sport</InputLabel>
              <Select labelId="diagnostics-sport-label" value={sportFilter} label="Sport" onChange={(e) => setSportFilter(e.target.value)}>
                <MenuItem value="all">All Sports</MenuItem>
                <MenuItem value="nba">NBA</MenuItem>
                <MenuItem value="nfl">NFL</MenuItem>
                <MenuItem value="mlb">MLB</MenuItem>
                <MenuItem value="soccer">Soccer</MenuItem>
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12} sm={6} md={2}>
            <FormControl fullWidth size="small">
              <InputLabel id="diagnostics-outcome-label">Outcome</InputLabel>
              <Select labelId="diagnostics-outcome-label" value={outcomeFilter} label="Outcome" onChange={(e) => setOutcomeFilter(e.target.value)}>
                <MenuItem value="">All Outcomes</MenuItem>
                <MenuItem value="success">Success</MenuItem>
                <MenuItem value="failed">Failed</MenuItem>
                <MenuItem value="running">Running</MenuItem>
                <MenuItem value="no_picks">No Picks</MenuItem>
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12} md={4}>
            <Box sx={{ display: "flex", gap: 1.5, justifyContent: { xs: "flex-start", md: "flex-end" } }}>
              <Button variant="contained" color="primary" onClick={() => loadDiagnostics()} startIcon={<RotateCcw size={16} />}>
                Filter
              </Button>
              <Button
                variant="outlined"
                color="secondary"
                onClick={() => setAdminOpen(true)}
                startIcon={<Key size={16} />}
              >
                {isAdminUnlocked ? "Admin Active" : "Admin Unlock"}
              </Button>
            </Box>
          </Grid>
        </Grid>
      </Card>

      {/* Error Alert */}
      {error && (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={() => loadDiagnostics()}>
              Retry
            </Button>
          }
        >
          {error}
        </Alert>
      )}

      {/* KPI Overview Tiles (Real live metrics) */}
      <Grid container spacing={2}>
        {[
          { label: "System Health", val: healthStatusLabel, color: healthStatusLabel === "Healthy" ? "success.main" : "warning.main" },
          { label: "Operations Recorded", val: `${operations.length} Runs`, color: "primary.main" },
          { label: "Queue Depth", val: `${diagHealth?.queue_depth ?? 0}`, color: "#3B82F6" },
          { label: "Avg Execution Latency", val: avgLatency !== null ? `${avgLatency} ms` : "—", color: "#FFF" },
        ].map((kpi) => (
          <Grid item xs={12} sm={6} md={3} key={kpi.label}>
            <Card sx={{ p: 2, bgcolor: "background.paper" }}>
              <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 700, textTransform: "uppercase" }}>
                {kpi.label}
              </Typography>
              <Typography variant="h4" component="p" sx={{ fontWeight: 800, color: kpi.color, fontFamily: "monospace", mt: 0.5 }}>
                {kpi.val}
              </Typography>
            </Card>
          </Grid>
        ))}
      </Grid>

      {diagHealth?.counters && (
        <Box sx={{ px: 0.5, mt: -1.5, color: "text.secondary" }}>
          <Typography variant="caption" sx={{ fontFamily: "monospace" }}>
            Events waiting to save: <strong>{diagHealth.queue_depth ?? 0}</strong> · Dropped events: <strong>{diagHealth.counters.dropped_events ?? 0}</strong> · Storage failures: <strong>{diagHealth.counters.write_failures ?? 0}</strong>
          </Typography>
        </Box>
      )}

      {/* Main Two-Column View: Operations Table (Left) + Detail & Stage Pipeline (Right) */}
      <Grid container spacing={3}>
        {/* Left: Operations Grid */}
        <Grid item xs={12} md={6}>
          <Card sx={{ bgcolor: "background.paper", overflow: "hidden" }}>
            <TableContainer sx={{ maxHeight: 600 }}>
              <Table stickyHeader size="small" aria-label="Diagnostic operations">
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ bgcolor: "#0D1322", fontWeight: 700 }}>Match</TableCell>
                    <TableCell sx={{ bgcolor: "#0D1322", fontWeight: 700 }}>Operation ID</TableCell>
                    <TableCell sx={{ bgcolor: "#0D1322", fontWeight: 700 }}>Sport</TableCell>
                    <TableCell sx={{ bgcolor: "#0D1322", fontWeight: 700 }}>Duration</TableCell>
                    <TableCell sx={{ bgcolor: "#0D1322", fontWeight: 700 }}>Outcome</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {operations.map((op) => (
                    // The whole row is clickable for pointer users; the button inside is the keyboard and
                    // screen reader entry point, and its click bubbles up to this handler.
                    <TableRow
                      key={op.operation_id}
                      hover
                      onClick={() => handleSelectOp(op)}
                      selected={selectedOp?.operation_id === op.operation_id}
                      sx={{ cursor: "pointer" }}
                    >
                      <TableCell sx={{ fontSize: "0.8rem", fontWeight: 700 }}>
                        <ButtonBase
                          aria-current={selectedOp?.operation_id === op.operation_id ? "true" : undefined}
                          sx={{ font: "inherit", textAlign: "left", color: "inherit", borderRadius: 0.5 }}
                        >
                          {operationTitle(op)}
                        </ButtonBase>
                      </TableCell>
                      <TableCell sx={{ fontFamily: "monospace", fontSize: "0.8rem", color: selectedOp?.operation_id === op.operation_id ? "primary.light" : "text.primary" }}>
                        {op.operation_id.length > 20 ? `${op.operation_id.substring(0, 20)}...` : op.operation_id}
                      </TableCell>
                      <TableCell>
                        <Chip label={(op.sport || "ALL").toUpperCase()} size="small" sx={{ height: 20, fontSize: "0.68rem" }} />
                      </TableCell>
                      <TableCell sx={{ fontFamily: "monospace", fontSize: "0.78rem" }}>
                        {formatDuration(op.duration_ms)}
                      </TableCell>
                      <TableCell>
                        <Chip
                          label={op.outcome}
                          size="small"
                          color={op.outcome === "success" ? "success" : op.outcome === "failed" ? "error" : "default"}
                          sx={{ height: 20, fontSize: "0.68rem" }}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                  {operations.length === 0 && !loading && !error && (
                    <TableRow>
                      <TableCell colSpan={5} sx={{ textAlign: "center", py: 3, color: "text.secondary" }}>
                        No operations recorded yet.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
            {operationsHasMore && (
              <Box sx={{ p: 1, display: "flex", justifyContent: "center" }}>
                <Button size="small" onClick={loadMoreOperations} disabled={loading}>Load more operations</Button>
              </Box>
            )}
          </Card>
        </Grid>

        {/* Right: Selected Operation Detail & Visual Stage Timeline */}
        <Grid item xs={12} md={6}>
          {selectedOp ? (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 2.5 }}>
              {/* Operation Summary Card */}
              <Card sx={{ p: 2.5, bgcolor: "background.paper" }}>
                <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 1, mb: 1.5 }}>
                  <Box>
                    <Typography variant="h6" component="h2" sx={{ fontWeight: 800 }}>Operation Summary</Typography>
                    <Typography variant="caption" sx={{ fontFamily: "monospace", color: "text.secondary" }}>
                      {selectedOp.operation_id}
                    </Typography>
                    <Typography variant="body2" sx={{ fontWeight: 700, mt: 0.5 }}>
                      {operationTitle(selectedOp)}
                    </Typography>
                  </Box>
                  <Button
                    variant="outlined"
                    size="small"
                    color="primary"
                    onClick={handleDownloadReport}
                    disabled={downloading}
                    startIcon={downloading ? <CircularProgress size={14} color="inherit" aria-hidden="true" /> : <Download size={14} />}
                  >
                    Sanitized Report
                  </Button>
                </Box>

                <Box sx={{ p: 1.5, bgcolor: "rgba(0,0,0,0.25)", borderRadius: "8px", mb: 2 }}>
                  <Typography variant="body2" sx={{ color: "text.primary", lineHeight: 1.6 }}>
                    {summaryText(selectedOp)}
                  </Typography>
                </Box>

                {detailError && (
                  <Alert severity="warning" sx={{ mb: 1.5 }} action={<Button color="inherit" size="small" onClick={() => void handleSelectOp(selectedOp)}>Retry</Button>}>
                    {detailError}
                  </Alert>
                )}

                {downloadNotice && (
                  <Alert severity={downloadNotice.severity} sx={{ mb: 1.5 }} onClose={() => setDownloadNotice(null)}>
                    {downloadNotice.message}
                  </Alert>
                )}

                {loadMoreError && (
                  <Alert severity="warning" sx={{ mb: 1.5 }} onClose={() => setLoadMoreError(null)}>
                    {loadMoreError}
                  </Alert>
                )}

                {childOperations.length > 0 && (
                  <Box sx={{ mb: 1.5 }}>
                    <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mb: 0.5 }}>
                      Child operations ({childOperations.length})
                    </Typography>
                    <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.75 }}>
                      {childOperations.map((child) => (
                        <Button key={child.operation_id} size="small" variant="outlined" onClick={() => openChildOperation(child)}>
                          {operationTitle(child)}
                        </Button>
                      ))}
                    </Box>
                    {childrenHasMore && <Button size="small" sx={{ mt: 0.75 }} disabled={loadingMore} onClick={() => void loadMoreChildren()}>Load more child operations</Button>}
                  </Box>
                )}

                <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 1, fontSize: "0.85rem", mb: 2 }}>
                  <div><span style={{ color: "#94A3B8" }}>Service:</span> <strong>{selectedOp.service}</strong></div>
                  <div><span style={{ color: "#94A3B8" }}>Sport:</span> <strong>{(selectedOp.sport || "unknown").toUpperCase()}</strong></div>
                  <div><span style={{ color: "#94A3B8" }}>Duration:</span> <strong>{formatDuration(selectedOp.duration_ms)}</strong></div>
                  <div><span style={{ color: "#94A3B8" }}>Started:</span> {formatDateTime(selectedOp.started_at)}</div>
                  <div><span style={{ color: "#94A3B8" }}>Outcome:</span> <strong style={{ color: selectedOp.outcome === "success" ? "#10B981" : "#F43F5E" }}>{selectedOp.outcome}</strong></div>
                </Box>

                {/* Completeness Status */}
                <Box sx={{ p: 1.2, bgcolor: "rgba(255,255,255,0.03)", borderRadius: "6px", mb: 1.5 }}>
                  <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                    <strong>Completeness:</strong> {getCompletenessText(selectedCompleteness || (selectedOp as any).completeness)}
                  </Typography>
                </Box>

                {/* What To Do Next Guidance Callout */}
                <Box sx={{ p: 1.5, bgcolor: "rgba(6, 182, 212, 0.08)", border: "1px solid rgba(6, 182, 212, 0.2)", borderRadius: "6px" }}>
                  <Typography variant="body2" sx={{ fontSize: "0.82rem", color: "#E2E8F0" }}>
                    <strong style={{ color: "#06B6D4" }}>What to do next:</strong> {getNextAction(selectedOp)}
                  </Typography>
                </Box>
              </Card>

              {/* Visual Pipeline Stage Timeline */}
              <Card sx={{ p: 2.5, bgcolor: "background.paper" }}>
                <Typography variant="subtitle2" component="h2" sx={{ fontWeight: 700, mb: 2 }}>
                  Pipeline Stage Progression
                </Typography>
                <Box component="ol" sx={{ m: 0, p: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 1.5 }}>
                  {(selectedOp.events || []).map((ev, idx) => (
                    <Box component="li" key={idx} sx={{ p: 1.5, bgcolor: "#070B14", borderRadius: "8px", border: "1px solid #1E293B" }}>
                      <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 0.5 }}>
                        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                          <CheckCircle2 size={16} color={ev.outcome === "failed" ? "#F43F5E" : "#10B981"} />
                          <Typography variant="body2" sx={{ fontWeight: 700 }}>
                            {ev.stage || ev.event}
                          </Typography>
                        </Box>
                        <Box sx={{ display: "flex", alignItems: "center", gap: 0.8 }}>
                          {ev.outcome && (
                            <Chip
                              label={ev.outcome}
                              size="small"
                              color={ev.outcome === "success" ? "success" : ev.outcome === "failed" ? "error" : "default"}
                              sx={{ height: 20, fontSize: "0.65rem" }}
                            />
                          )}
                          {ev.duration_ms != null && (
                            <Chip label={formatDuration(ev.duration_ms)} size="small" sx={{ height: 20, fontSize: "0.7rem", fontFamily: "monospace" }} />
                          )}
                        </Box>
                      </Box>
                      <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                        Event: {ev.event} • Level: {ev.level} • {formatTime(diagnosticEventTime(ev), "Time unavailable")}
                      </Typography>
                      {ev.metadata?.error_code && (
                        <Typography variant="caption" sx={{ color: "error.light", display: "block", mt: 0.3 }}>
                          Recorded cause: {String(ev.metadata.error_code).replace(/_/g, " ")}
                        </Typography>
                      )}
                      {ev.metadata?.reason_counts && Object.keys(ev.metadata.reason_counts).length > 0 && (
                        <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mt: 0.3 }}>
                          Excluded inputs: {Object.entries(ev.metadata.reason_counts).map(([r, c]) => `${r.replace(/_/g, " ")}: ${c}`).slice(0, 10).join(", ")}
                        </Typography>
                      )}
                    </Box>
                  ))}
                </Box>
                {(!selectedOp.events || selectedOp.events.length === 0) && (
                  <Typography variant="body2" sx={{ color: "text.secondary", py: 2, textAlign: "center" }}>
                    No discrete events recorded for this operation.
                  </Typography>
                )}
                {eventsHasMore && <Button size="small" sx={{ mt: 1.5 }} disabled={loadingMore} onClick={() => void loadMoreEvents()}>Load more retained events</Button>}
              </Card>

              {/* Admin Unlocked Technical Stack Trace (If unlocked) */}
              {isAdminUnlocked && (
                <Card sx={{ p: 2.5, bgcolor: "#0D1322", border: "1px solid #F43F5E" }}>
                  <Typography variant="subtitle2" component="h2" sx={{ color: "error.light", fontWeight: 700, mb: 1 }}>
                    Admin Unredacted Technical Telemetry
                  </Typography>
                  <JsonBlock label="Admin telemetry" value={selectedOp} />
                </Card>
              )}
            </Box>
          ) : (
            <Card sx={{ p: 6, textAlign: "center", bgcolor: "background.paper", borderStyle: "dashed" }}>
              <Activity size={40} color="#7A8AA3" style={{ marginBottom: 12 }} />
              <Typography variant="h6" component="p" sx={{ color: "text.secondary" }}>
                Select an operation from the left table to inspect telemetry and execution stages
              </Typography>
            </Card>
          )}
        </Grid>
      </Grid>

      {/* Admin Unlock Dialog */}
      <Dialog open={adminOpen} onClose={() => setAdminOpen(false)}>
        <DialogTitle>Unlock Admin Telemetry</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
            Provide the system admin key (<code>COLMILLO_ADMIN_API_KEY</code>) to view unredacted exceptions, stack traces, and internal worker IDs.
          </Typography>
          <Box component="form" id="admin-unlock-form" onSubmit={handleAdminUnlock}>
            <TextField
              autoFocus
              fullWidth
              type="password"
              label="Admin API Key"
              value={adminKey}
              onChange={(e) => setAdminKey(e.target.value)}
              slotProps={{ htmlInput: { autoComplete: "off" } }}
            />
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAdminOpen(false)}>Cancel</Button>
          <Button type="submit" form="admin-unlock-form" variant="contained" color="secondary">
            Unlock
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
