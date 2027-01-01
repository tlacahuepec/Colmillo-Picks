import React, { useState, useEffect, useRef } from "react";
import {
  Box,
  Grid,
  Card,
  Typography,
  Button,
  Chip,
  Select,
  Switch,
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
  TextField,
} from "@mui/material";
import { Database, ShieldCheck } from "../components/Common/icons";
import { api } from "../api/client";
import { CatalogCanonicalRef, CatalogEventItem, CatalogHealthSummary, CatalogLeaguePriority, CatalogRefreshJob, CatalogSnapshotItem, CatalogSportSetting } from "../api/types";
import { PageHeader } from "../components/Common/PageHeader";
import { visuallyHidden } from "../components/Common/visuallyHidden";
import { isRecord, loadPageDraft, localDay, savePageDraft } from "../state/pageDrafts";
import { formatDateTime } from "../utils/format";

const JOB_POLL_INTERVAL_MS = 1000;
/** Refreshes call several providers; past this the job is left to finish in the background. */
const JOB_MAX_WAIT_MS = 10 * 60 * 1000;
/** A single dropped request must not abandon a refresh that is still running. */
const JOB_MAX_CONSECUTIVE_FAILURES = 3;
const TERMINAL_JOB_STATES: ReadonlySet<string> = new Set(["success", "partial", "failed", "interrupted"]);

const sleep = (milliseconds: number) => new Promise<void>((resolve) => window.setTimeout(resolve, milliseconds));

const teamName = (team?: CatalogCanonicalRef) => team?.display_name || team?.canonical_id || "";
const matchupLabel = (event: CatalogEventItem) =>
  event.home_team && event.away_team ? `${teamName(event.home_team)} vs ${teamName(event.away_team)}` : "Scheduled Match";
type CatalogDraft = { sportFilter: string; newSport: string };
const defaultCatalogDraft = (): CatalogDraft => ({ sportFilter: "all", newSport: "" });
const isCatalogDraft = (value: unknown): value is CatalogDraft => isRecord(value) && typeof value.sportFilter === "string" && typeof value.newSport === "string";

export const CatalogPage: React.FC = () => {
  const [initialDraft] = useState(() => loadPageDraft("catalog", defaultCatalogDraft(), isCatalogDraft));
  const [sportFilter, setSportFilter] = useState<string>(initialDraft.sportFilter);
  const [events, setEvents] = useState<CatalogEventItem[]>([]);
  const [health, setHealth] = useState<CatalogHealthSummary | null>(null);
  const [selectedSnapshot, setSelectedSnapshot] = useState<CatalogSnapshotItem | null>(null);
  const [snapshotModalOpen, setSnapshotModalOpen] = useState<boolean>(false);
  const [loadingSnapshotId, setLoadingSnapshotId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [refreshMessage, setRefreshMessage] = useState<string | null>(null);
  const [sportSettings, setSportSettings] = useState<CatalogSportSetting[]>([]);
  const [newSport, setNewSport] = useState<string>(initialDraft.newSport);
  const [savingSport, setSavingSport] = useState<string | null>(null);
  const [leaguePriorities, setLeaguePriorities] = useState<CatalogLeaguePriority[]>([]);
  const [priorityDrafts, setPriorityDrafts] = useState<Record<string, string>>({});
  const [newPrioritySport, setNewPrioritySport] = useState("soccer");
  const [newPriorityLeague, setNewPriorityLeague] = useState("");
  const [newPriorityValue, setNewPriorityValue] = useState("80");
  const [savingPriority, setSavingPriority] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const loadRequestRef = useRef(0);

  // Leaving the page must stop a refresh from polling forever in the background.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    savePageDraft("catalog", { sportFilter, newSport });
  }, [sportFilter, newSport]);

  useEffect(() => {
    loadCatalogData();
  }, [sportFilter]);

  const loadCatalogData = async () => {
    // Responses can arrive out of order when the filter changes quickly; only the latest may update the page.
    const requestId = ++loadRequestRef.current;
    setLoading(true);
    setError(null);
    try {
      // Keep Catalog usable against an older API during a rolling deploy; the
      // priority controls simply appear empty until that API is available.
      const prioritiesRequest = typeof api.listCatalogLeaguePriorities === "function"
        ? api.listCatalogLeaguePriorities()
        : Promise.resolve({ items: [] as CatalogLeaguePriority[] });
      const [data, settings, priorities] = await Promise.all([
        api.listCatalogEvents({ sport: sportFilter !== "all" ? sportFilter : undefined }),
        api.listCatalogSettings(),
        prioritiesRequest,
      ]);
      if (loadRequestRef.current !== requestId) return;
      setEvents(data.items || []);
      setHealth(data.catalog || null);
      setSportSettings(settings.items || []);
      setLeaguePriorities(priorities.items || []);
      setPriorityDrafts(Object.fromEntries((priorities.items || []).map((item) => [`${item.sport}/${item.league}`, String(item.priority)])));
    } catch (err: any) {
      if (loadRequestRef.current !== requestId) return;
      setError(err.message || "Failed to load catalog events");
      setEvents([]);
      setHealth(null);
    } finally {
      if (loadRequestRef.current === requestId) setLoading(false);
    }
  };

  const handleSaveLeaguePriority = async (sport: string, league: string, rawPriority: string) => {
    const priority = Number(rawPriority);
    if (!Number.isInteger(priority) || priority < 0 || priority > 100) {
      setError("League priority must be a whole number from 0 to 100.");
      return;
    }
    const key = `${sport}/${league}`;
    setSavingPriority(key);
    setError(null);
    try {
      await api.updateCatalogLeaguePriority(sport, league, priority);
      await loadCatalogData();
    } catch (err: any) {
      setError(err.message || "Failed to save league priority");
    } finally {
      setSavingPriority(null);
    }
  };

  const handleDeleteLeaguePriority = async (sport: string, league: string) => {
    const key = `${sport}/${league}`;
    setSavingPriority(key);
    setError(null);
    try {
      await api.deleteCatalogLeaguePriority(sport, league);
      await loadCatalogData();
    } catch (err: any) {
      setError(err.message || "Failed to remove league priority");
    } finally {
      setSavingPriority(null);
    }
  };

  const handleAddLeaguePriority = async () => {
    if (!newPrioritySport.trim() || !newPriorityLeague.trim()) return;
    await handleSaveLeaguePriority(newPrioritySport, newPriorityLeague, newPriorityValue);
    setNewPriorityLeague("");
  };

  const handleSportSetting = async (sport: string, enabled: boolean) => {
    setSavingSport(sport);
    setError(null);
    try {
      await api.updateCatalogSport(sport, enabled);
      if (!enabled && sportFilter === sport) setSportFilter("all");
      await loadCatalogData();
    } catch (err: any) {
      setError(err.message || "Failed to update catalog sport");
    } finally {
      setSavingSport(null);
    }
  };

  const handleAddSport = async () => {
    const sport = newSport.trim();
    if (!sport) return;
    await handleSportSetting(sport, true);
    setNewSport("");
  };

  const handleInspectSnapshot = async (eventId: string) => {
    if (loadingSnapshotId) return;
    setLoadingSnapshotId(eventId);
    setSnapshotError(null);
    try {
      const snapshot = await api.getCatalogSnapshot(eventId);
      setSelectedSnapshot(snapshot);
      setSnapshotModalOpen(true);
    } catch (err: any) {
      setSnapshotError(err.message || "Failed to load event snapshot");
    } finally {
      setLoadingSnapshotId(null);
    }
  };

  /** Polls until the job reaches a final state; null means it was abandoned (page closed or wait limit hit). */
  const waitForJob = async (jobId: string): Promise<CatalogRefreshJob | null> => {
    const startedAt = Date.now();
    let consecutiveFailures = 0;
    while (mountedRef.current) {
      try {
        const job = await api.getCatalogJob(jobId);
        consecutiveFailures = 0;
        if (TERMINAL_JOB_STATES.has(job.state)) return job;
      } catch (err) {
        consecutiveFailures += 1;
        if (consecutiveFailures >= JOB_MAX_CONSECUTIVE_FAILURES) throw err;
      }
      if (Date.now() - startedAt >= JOB_MAX_WAIT_MS) return null;
      await sleep(JOB_POLL_INTERVAL_MS);
    }
    return null;
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setRefreshMessage("Starting Fanatics Markets refresh...");
    setError(null);
    try {
      const accepted = await api.refreshCatalog(localDay());
      const job = await waitForJob(accepted.job_id);
      if (!mountedRef.current) return;
      if (!job) {
        setRefreshMessage("The refresh is still running in the background. Reload this page later to see the new data.");
        return;
      }
      const summary = typeof job.summary === "object" && job.summary
        ? ` Saved ${job.summary.snapshots ?? 0} snapshots and ${job.summary.market_observations ?? 0} prediction-market observations.`
        : job.summary ? ` ${job.summary}` : "";
      setRefreshMessage(`Refresh ${job.state}.${summary}`);
      await loadCatalogData();
    } catch (err: any) {
      if (!mountedRef.current) return;
      setError(err.message || "Catalog refresh failed");
      setRefreshMessage(null);
    } finally {
      if (mountedRef.current) setRefreshing(false);
    }
  };

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 3 }}>
      <PageHeader
        title="Daily Sports Intelligence Catalog"
        description="Local SQLite repository holding daily schedule preparation, canonical sports contracts, and field-level freshness."
        actions={
          <Box sx={{ display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap" }}>
            <Button variant="contained" onClick={handleRefresh} disabled={refreshing} startIcon={refreshing ? <CircularProgress size={16} color="inherit" aria-hidden="true" /> : <Database size={16} />}>
              {refreshing ? "Refreshing…" : "Refresh Today's Intelligence"}
            </Button>
            <Chip
              icon={<ShieldCheck size={14} color="#10B981" />}
              label="Catalog Shadow Mode: Active"
              variant="outlined"
              sx={{ color: "success.main", borderColor: "rgba(16, 185, 129, 0.4)", fontWeight: 700 }}
            />
          </Box>
        }
      />

      {refreshMessage && <Alert severity="info" role="status" onClose={() => setRefreshMessage(null)}>{refreshMessage}</Alert>}

      {/* Error Alert */}
      {error && (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={loadCatalogData}>
              Retry
            </Button>
          }
        >
          {error}
        </Alert>
      )}

      {snapshotError && (
        <Alert severity="error" onClose={() => setSnapshotError(null)}>
          {snapshotError}
        </Alert>
      )}

      <Card sx={{ p: 2.5, bgcolor: "background.paper" }}>
        <Box sx={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 2, alignItems: "center", mb: 1 }}>
          <Box>
            <Typography variant="h6" component="h2" sx={{ fontWeight: 700 }}>Catalog Sports</Typography>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Disabled sports stay retained locally but are hidden and skipped by future refreshes.
            </Typography>
          </Box>
          <Box sx={{ display: "flex", gap: 1, alignItems: "center" }}>
            <TextField
              size="small"
              label="Add sport"
              value={newSport}
              onChange={(event) => setNewSport(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") void handleAddSport(); }}
            />
            <Button variant="outlined" onClick={() => void handleAddSport()} disabled={!newSport.trim() || savingSport !== null}>
              Enable
            </Button>
          </Box>
        </Box>
        {sportSettings.length > 0 ? (
          <Box component="ul" aria-label="Catalog sports" sx={{ m: 0, p: 0, listStyle: "none", display: "flex", flexWrap: "wrap", gap: 1 }}>
            {sportSettings.map((setting) => (
              <Box component="li" key={setting.sport} sx={{ display: "flex", alignItems: "center", border: "1px solid", borderColor: "divider", borderRadius: 1, px: 1 }}>
                <Switch
                  size="small"
                  checked={setting.enabled}
                  disabled={savingSport !== null}
                  onChange={(_event, enabled) => void handleSportSetting(setting.sport, enabled)}
                  inputProps={{ "aria-label": `Enable ${setting.sport} catalog` }}
                />
                <Typography variant="body2" sx={{ fontWeight: 700 }}>{setting.sport}</Typography>
                <Typography variant="caption" sx={{ color: "text.secondary", ml: 0.75 }}>
                  {setting.retained_events} retained
                </Typography>
              </Box>
            ))}
          </Box>
        ) : (
          <Typography variant="body2" color="text.secondary">No catalog sports discovered yet.</Typography>
        )}
      </Card>

      <Card sx={{ p: 2.5, bgcolor: "background.paper" }}>
        <Typography variant="h6" component="h2" sx={{ fontWeight: 700 }}>League priority for suggestions</Typography>
        <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
          Higher numbers are considered first within the same sport when discovering matches and generating Best Today. Unlisted leagues rank at 0.
        </Typography>
        <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", mb: 2 }}>
          <TextField size="small" label="Sport" value={newPrioritySport} onChange={(event) => setNewPrioritySport(event.target.value)} />
          <TextField size="small" label="League" placeholder="e.g. europa_league" value={newPriorityLeague} onChange={(event) => setNewPriorityLeague(event.target.value)} />
          <TextField size="small" label="Priority (0-100)" type="number" value={newPriorityValue} onChange={(event) => setNewPriorityValue(event.target.value)} inputProps={{ min: 0, max: 100, step: 1 }} />
          <Button variant="outlined" onClick={() => void handleAddLeaguePriority()} disabled={!newPriorityLeague.trim() || savingPriority !== null}>Add / save</Button>
        </Box>
        <TableContainer>
          <Table size="small" aria-label="League priority table">
            <TableHead><TableRow><TableCell sx={{ fontWeight: 700 }}>Sport</TableCell><TableCell sx={{ fontWeight: 700 }}>League</TableCell><TableCell sx={{ fontWeight: 700 }}>Priority</TableCell><TableCell sx={{ fontWeight: 700 }}>Action</TableCell></TableRow></TableHead>
            <TableBody>
              {leaguePriorities.map((item) => {
                const key = `${item.sport}/${item.league}`;
                return <TableRow key={key} hover>
                  <TableCell>{item.sport}</TableCell><TableCell>{item.league}</TableCell>
                  <TableCell><TextField size="small" type="number" value={priorityDrafts[key] ?? String(item.priority)} onChange={(event) => setPriorityDrafts((current) => ({ ...current, [key]: event.target.value }))} inputProps={{ min: 0, max: 100, step: 1, "aria-label": `Priority for ${item.sport} ${item.league}` }} sx={{ width: 110 }} /></TableCell>
                  <TableCell><Box sx={{ display: "flex", gap: 1 }}><Button size="small" onClick={() => void handleSaveLeaguePriority(item.sport, item.league, priorityDrafts[key] ?? String(item.priority))} disabled={savingPriority !== null}>Save</Button><Button size="small" color="warning" onClick={() => void handleDeleteLeaguePriority(item.sport, item.league)} disabled={savingPriority !== null}>Remove</Button></Box></TableCell>
                </TableRow>;
              })}
              {leaguePriorities.length === 0 && <TableRow><TableCell colSpan={4} sx={{ color: "text.secondary" }}>No league priorities configured.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
      </Card>

      {/* Operational Health KPIs */}
      <Grid container spacing={2}>
        {[
          { label: "Tracked Events", val: health?.events ?? 0, color: "#FFF" },
          { label: "Normalized Snapshots", val: health?.snapshots ?? 0, color: "primary.main" },
          { label: "Provider Observations", val: health?.observations ?? 0, color: "success.main" },
          { label: "Raw Archives", val: health?.raw_archives ?? 0, color: "#3B82F6" },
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

      {/* Filter and Events Table */}
      <Card sx={{ p: 2.5, bgcolor: "background.paper" }}>
        <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 2 }}>
          <Typography variant="h6" component="h2" sx={{ fontWeight: 700 }}>Events Catalog</Typography>
          <FormControl size="small" sx={{ width: 160 }}>
            <InputLabel id="catalog-sport-filter-label">Sport</InputLabel>
            <Select labelId="catalog-sport-filter-label" value={sportFilter} label="Sport" onChange={(e) => setSportFilter(e.target.value)}>
              <MenuItem value="all">All Sports</MenuItem>
              {sportSettings.filter((setting) => setting.enabled).map((setting) => (
                <MenuItem key={setting.sport} value={setting.sport}>{setting.sport.toUpperCase()}</MenuItem>
              ))}
            </Select>
          </FormControl>
        </Box>

        <TableContainer>
          <Table size="small" aria-label="Catalog events">
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 700 }}>Canonical Event ID</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>Sport / League</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>Matchup</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>Scheduled Kickoff</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>Status</TableCell>
                <TableCell sx={{ fontWeight: 700 }}>Action</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {events.map((ev) => (
                <TableRow key={ev.event_id} hover>
                  <TableCell sx={{ fontFamily: "monospace", fontSize: "0.8rem", color: "primary.light" }}>
                    {ev.event_id}
                  </TableCell>
                  <TableCell>
                    <Chip label={ev.sport.toUpperCase()} size="small" sx={{ height: 20, fontSize: "0.68rem" }} />
                  </TableCell>
                  <TableCell sx={{ fontWeight: 600 }}>
                    {matchupLabel(ev)}
                  </TableCell>
                  <TableCell sx={{ color: "text.secondary", fontSize: "0.8rem" }}>
                    {formatDateTime(ev.start_time)}
                  </TableCell>
                  <TableCell>
                    <Chip label={ev.status} size="small" color="success" sx={{ height: 20, fontSize: "0.68rem" }} />
                  </TableCell>
                  <TableCell>
                    <Button
                      size="small"
                      variant="outlined"
                      color="primary"
                      disabled={loadingSnapshotId !== null}
                      aria-label={`Inspect Snapshot for ${matchupLabel(ev)}`}
                      startIcon={loadingSnapshotId === ev.event_id ? <CircularProgress size={12} color="inherit" aria-hidden="true" /> : undefined}
                      onClick={() => handleInspectSnapshot(ev.event_id)}
                    >
                      Inspect Snapshot
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {events.length === 0 && !loading && !error && (
                <TableRow>
                  <TableCell colSpan={6} sx={{ textAlign: "center", py: 4, color: "text.secondary" }}>
                    No events found in catalog for this filter.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Card>

      {/* Snapshot Inspector Modal */}
      <Dialog
        open={snapshotModalOpen}
        onClose={() => setSnapshotModalOpen(false)}
        maxWidth="md"
        fullWidth
        PaperProps={{ sx: { bgcolor: "#0D1322", p: 1 } }}
      >
        <DialogTitle sx={{ fontWeight: 800 }}>Canonical Snapshot Inspection</DialogTitle>
        <DialogContent>
          {selectedSnapshot && (
            <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <Box sx={{ p: 1.5, bgcolor: "#070B14", borderRadius: "8px", border: "1px solid #1E293B" }}>
                <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                  Snapshot ID: {selectedSnapshot.snapshot_id} • Version: {selectedSnapshot.normalization_version}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 700, mt: 0.5 }}>
                  Completeness: <span style={{ color: "#10B981" }}>{selectedSnapshot.completeness}</span>
                </Typography>
              </Box>

              <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
                <Chip label={`${selectedSnapshot.payload?.prediction_markets?.length || 0} prediction markets`} size="small" color="primary" />
                <Chip label={`${selectedSnapshot.payload?.lineups?.length || 0} lineups`} size="small" />
                <Chip label={`${selectedSnapshot.payload?.injuries?.length || 0} injuries`} size="small" />
                <Chip label={`${selectedSnapshot.payload?.missing_fields?.length || 0} missing resources`} size="small" color="warning" />
              </Box>

              {(selectedSnapshot.payload?.prediction_markets || []).length > 0 && (
                <>
                  <Box>
                    <Typography variant="subtitle2" component="h3" sx={{ fontWeight: 700 }}>Prediction Markets</Typography>
                    <Typography variant="caption" sx={{ color: "text.secondary" }}>
                      Fanatics Markets contract data, not sportsbook odds.
                    </Typography>
                  </Box>
                  <Table size="small" aria-label="Prediction markets">
                    <TableHead>
                      <TableRow>
                        <TableCell>Market</TableCell>
                        <TableCell>Selection</TableCell>
                        <TableCell>Probability</TableCell>
                        <TableCell>Volume</TableCell>
                        <TableCell>Observed</TableCell>
                        <TableCell>Source</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {selectedSnapshot.payload.prediction_markets.map((market: any, index: number) => (
                        <TableRow key={`${market.market_id}-${market.selection}-${index}`}>
                          <TableCell>{market.market_type}</TableCell>
                          <TableCell sx={{ fontWeight: 600 }}>{market.selection}</TableCell>
                          <TableCell>{market.displayed_price || "—"}</TableCell>
                          <TableCell>{market.volume || "—"}</TableCell>
                          <TableCell>{formatDateTime(market.observed_at)}</TableCell>
                          <TableCell>
                            {market.source_url ? (
                              <a href={market.source_url} target="_blank" rel="noreferrer">
                                View source{" "}
                                <Box component="span" sx={visuallyHidden}>(opens in new tab)</Box>
                              </a>
                            ) : "—"}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </>
              )}

              {(selectedSnapshot.payload?.missing_fields || []).length > 0 && (
                <Alert severity="info" role="status">
                  This refresh does not yet include: {selectedSnapshot.payload.missing_fields.join(", ")}.
                </Alert>
              )}

              <Typography variant="subtitle2" component="h3" sx={{ fontWeight: 700 }}>
                Field-Level Freshness Evaluation
              </Typography>

              <Table size="small" aria-label="Field freshness">
                <TableHead>
                  <TableRow>
                    <TableCell>Resource Field</TableCell>
                    <TableCell>Observed At</TableCell>
                    <TableCell>Freshness Status</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {(selectedSnapshot.payload?.fields || []).map((f: any) => (
                    <TableRow key={f.name}>
                      <TableCell sx={{ fontFamily: "monospace", fontSize: "0.85rem" }}>{f.name}</TableCell>
                      <TableCell sx={{ color: "text.secondary" }}>{formatDateTime(f.observed_at, String(f.observed_at ?? "—"))}</TableCell>
                      <TableCell>
                        <Chip
                          label={f.status}
                          size="small"
                          color={f.status === "FRESH" ? "success" : "warning"}
                          sx={{ height: 20, fontSize: "0.7rem", fontWeight: 700 }}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                  {(selectedSnapshot.payload?.fields || []).length === 0 && (
                    <TableRow>
                      <TableCell colSpan={3} sx={{ color: "text.secondary" }}>
                        No field-level intelligence has been collected for this snapshot yet.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSnapshotModalOpen(false)} variant="contained" color="primary">
            Close
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};
