import React, { useEffect, useState } from "react";
import {
  Box,
  Grid,
  Card,
  Typography,
  Button,
  Chip,
  Select,
  MenuItem,
  FormControl,
  InputLabel,
  FormControlLabel,
  Checkbox,
  LinearProgress,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Alert,
} from "@mui/material";
import { CheckCircle2, XCircle, Play, Globe, BookOpen } from "../components/Common/icons";
import { api } from "../api/client";
import { GroundingAuditResult } from "../api/types";
import { PageHeader } from "../components/Common/PageHeader";
import { StatusRegion } from "../components/Common/StatusRegion";
import { isRecord, loadPageDraft, savePageDraft } from "../state/pageDrafts";
import { EMPTY_VALUE, formatNumber, formatPercent } from "../utils/format";

type GroundingDraft = { numPlayers: number; numAttempts: number; useBibleStyle: boolean };
const defaultGroundingDraft = (): GroundingDraft => ({ numPlayers: 3, numAttempts: 2, useBibleStyle: false });
const isGroundingDraft = (value: unknown): value is GroundingDraft => isRecord(value) && typeof value.numPlayers === "number" && typeof value.numAttempts === "number" && typeof value.useBibleStyle === "boolean";

export const GroundingAuditPage: React.FC = () => {
  const [initialDraft] = useState(() => loadPageDraft("grounding", defaultGroundingDraft(), isGroundingDraft));
  const [numPlayers, setNumPlayers] = useState<number>(initialDraft.numPlayers);
  const [numAttempts, setNumAttempts] = useState<number>(initialDraft.numAttempts);
  const [useBibleStyle, setUseBibleStyle] = useState<boolean>(initialDraft.useBibleStyle);
  const [running, setRunning] = useState<boolean>(false);
  const [auditData, setAuditData] = useState<GroundingAuditResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<string>("");

  useEffect(() => {
    savePageDraft("grounding", { numPlayers, numAttempts, useBibleStyle });
  }, [numPlayers, numAttempts, useBibleStyle]);

  const handleRunAudit = async () => {
    setRunning(true);
    setError(null);
    setAnnouncement("");

    try {
      const res = await api.runGroundingAudit({
        num_players: numPlayers,
        num_attempts: numAttempts,
        use_bible_style: useBibleStyle,
      });
      setAuditData(res);
      const evaluated = res.players?.length ?? 0;
      setAnnouncement(`Audit complete: ${evaluated} ${evaluated === 1 ? "player" : "players"} evaluated.`);
    } catch (err: any) {
      setError(err.message || "Failed to execute grounding quality audit");
      setAuditData(null);
    } finally {
      setRunning(false);
    }
  };

  const players = auditData?.players ?? [];
  const sources = auditData?.sources ?? [];
  const bibleExpected = auditData?.bible_expected ?? [];

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 3 }}>
      <PageHeader
        title="Grounding Quality Audit"
        description="Evaluates Gemini search grounding quality: field-fill rate, source-URL presence, critical null rate, and cross-attempt consistency."
      />
      <StatusRegion message={announcement} />

      {/* Audit Configuration Card */}
      <Card sx={{ p: 3, bgcolor: "background.paper" }}>
        <Grid container spacing={2} alignItems="center">
          <Grid item xs={12} sm={3}>
            <FormControl fullWidth size="small">
              <InputLabel id="audit-players-label">Players to Test</InputLabel>
              <Select labelId="audit-players-label" value={numPlayers} label="Players to Test" onChange={(e) => setNumPlayers(Number(e.target.value))}>
                <MenuItem value={1}>1 Player (Fast)</MenuItem>
                <MenuItem value={2}>2 Players</MenuItem>
                <MenuItem value={3}>3 Players (Standard)</MenuItem>
                <MenuItem value={5}>5 Players (Full Slate)</MenuItem>
              </Select>
            </FormControl>
          </Grid>

          <Grid item xs={12} sm={3}>
            <FormControl fullWidth size="small">
              <InputLabel id="audit-attempts-label">Attempts Per Player</InputLabel>
              <Select labelId="audit-attempts-label" value={numAttempts} label="Attempts Per Player" onChange={(e) => setNumAttempts(Number(e.target.value))}>
                <MenuItem value={1}>1 Attempt (temp=default)</MenuItem>
                <MenuItem value={2}>2 Attempts (temp=0.7)</MenuItem>
                <MenuItem value={3}>3 Attempts (temp=1.0 consistency)</MenuItem>
              </Select>
            </FormControl>
          </Grid>

          <Grid item xs={12} sm={4}>
            <FormControlLabel
              control={<Checkbox checked={useBibleStyle} onChange={(e) => setUseBibleStyle(e.target.checked)} color="primary" />}
              label={
                <Typography variant="body2">
                  Use Bible-Style Prompt (Explicit URLs + Anti-patterns)
                </Typography>
              }
            />
          </Grid>

          <Grid item xs={12} sm={2}>
            <Button
              variant="contained"
              color="primary"
              fullWidth
              disabled={running}
              onClick={handleRunAudit}
              startIcon={<Play size={16} />}
              sx={{ py: 1, fontWeight: 700 }}
            >
              {running ? "Auditing..." : "Run Audit"}
            </Button>
          </Grid>
        </Grid>

        {running && (
          // The API reports no intermediate progress, so the bar is indeterminate rather than a guess.
          <Box role="status" aria-live="polite" sx={{ mt: 2.5 }}>
            <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mb: 0.5 }}>
              Running grounding audit. This can take a minute or two while each player is researched...
            </Typography>
            <LinearProgress aria-hidden="true" color="primary" sx={{ height: 6, borderRadius: 3 }} />
          </Box>
        )}
      </Card>

      {error && (
        <Alert severity="error">
          {error}
        </Alert>
      )}

      {/* Results Section */}
      {auditData && (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 3 }}>
          {/* Summary Metric Tiles */}
          <Grid container spacing={2}>
            <Grid item xs={12} sm={4}>
              <Card sx={{ p: 2.5, bgcolor: "background.paper", border: "1px solid rgba(16, 185, 129, 0.3)" }}>
                <Typography variant="caption" sx={{ color: "text.secondary", textTransform: "uppercase", fontWeight: 700 }}>
                  Avg Field-Fill Rate
                </Typography>
                <Typography variant="h4" component="p" sx={{ fontWeight: 800, color: "success.main", fontFamily: "monospace", mt: 0.5 }}>
                  {formatPercent(auditData.summary?.avg_field_fill_rate)}
                </Typography>
                <Typography variant="caption" sx={{ color: "text.secondary" }}>
                  Percentage of required scoring fields populated
                </Typography>
              </Card>
            </Grid>

            <Grid item xs={12} sm={4}>
              <Card sx={{ p: 2.5, bgcolor: "background.paper", border: "1px solid rgba(6, 182, 212, 0.3)" }}>
                <Typography variant="caption" sx={{ color: "text.secondary", textTransform: "uppercase", fontWeight: 700 }}>
                  Avg Source-URL Presence
                </Typography>
                <Typography variant="h4" component="p" sx={{ fontWeight: 800, color: "primary.main", fontFamily: "monospace", mt: 0.5 }}>
                  {formatPercent(auditData.summary?.avg_source_url_presence)}
                </Typography>
                <Typography variant="caption" sx={{ color: "text.secondary" }}>
                  Grounded web citations attached
                </Typography>
              </Card>
            </Grid>

            <Grid item xs={12} sm={4}>
              <Card sx={{ p: 2.5, bgcolor: "background.paper", border: "1px solid rgba(245, 158, 11, 0.3)" }}>
                <Typography variant="caption" sx={{ color: "text.secondary", textTransform: "uppercase", fontWeight: 700 }}>
                  Avg Critical-Null Rate
                </Typography>
                <Typography variant="h4" component="p" sx={{ fontWeight: 800, color: "warning.main", fontFamily: "monospace", mt: 0.5 }}>
                  {formatPercent(auditData.summary?.avg_critical_null_rate)}
                </Typography>
                <Typography variant="caption" sx={{ color: "text.secondary" }}>
                  Missing critical line or availability metrics
                </Typography>
              </Card>
            </Grid>
          </Grid>

          {/* Per-Player Results Grid */}
          <Card sx={{ p: 2.5, bgcolor: "background.paper" }}>
            <Typography variant="h6" component="h2" sx={{ fontWeight: 700, mb: 1.5 }}>
              Per-Player Quality Metrics
            </Typography>
            <TableContainer>
              <Table size="small" aria-label="Per-player quality metrics">
                <TableHead>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 700 }}>Player</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Fill Rate</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Source URLs</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Critical Nulls</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Confidence</TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>Consistency (CV)</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {players.map((p) => (
                    <TableRow key={p.player}>
                      <TableCell sx={{ fontWeight: 600 }}>{p.player}</TableCell>
                      <TableCell sx={{ color: "success.main", fontFamily: "monospace" }}>{formatPercent(p.fill_rate, 0)}</TableCell>
                      <TableCell sx={{ fontFamily: "monospace" }}>{formatPercent(p.source_urls_presence, 0)}</TableCell>
                      <TableCell sx={{ fontFamily: "monospace" }}>{p.critical_nulls ?? EMPTY_VALUE}</TableCell>
                      <TableCell sx={{ fontWeight: 700, color: "primary.light" }}>{p.confidence_score ?? EMPTY_VALUE}</TableCell>
                      <TableCell sx={{ fontFamily: "monospace" }}>{formatNumber(p.consistency_cv, 3)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Card>

          {/* Observed Sources & Bible Checklist */}
          <Grid container spacing={3}>
            {/* Grounding Sources Observed */}
            <Grid item xs={12} md={6}>
              <Card sx={{ p: 2.5, bgcolor: "background.paper" }}>
                <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1.5 }}>
                  <Globe size={18} color="#06B6D4" />
                  <Typography variant="h6" component="h2" sx={{ fontWeight: 700 }}>Grounding Sources Observed</Typography>
                </Box>
                <Box component="ul" sx={{ m: 0, p: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 1 }}>
                  {sources.map((s) => (
                    <Box component="li" key={s.domain} sx={{ display: "flex", justifyContent: "space-between", py: 0.5, borderBottom: "1px solid #1E293B" }}>
                      <Typography variant="body2" sx={{ fontFamily: "monospace" }}>{s.domain}</Typography>
                      <Chip label={`${s.count} hits`} size="small" sx={{ height: 20, fontSize: "0.7rem" }} />
                    </Box>
                  ))}
                </Box>
              </Card>
            </Grid>

            {/* Bible Expected Sources */}
            <Grid item xs={12} md={6}>
              <Card sx={{ p: 2.5, bgcolor: "background.paper" }}>
                <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1.5 }}>
                  <BookOpen size={18} color="#10B981" />
                  <Typography variant="h6" component="h2" sx={{ fontWeight: 700 }}>Bible Expected Sources Verification</Typography>
                </Box>
                <Box component="ul" sx={{ m: 0, p: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 1 }}>
                  {bibleExpected.map((b) => (
                    <Box component="li" key={b.source} sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", py: 0.5, borderBottom: "1px solid #1E293B" }}>
                      <Typography variant="body2" sx={{ fontFamily: "monospace" }}>{b.source}</Typography>
                      {b.present ? (
                        <Chip icon={<CheckCircle2 size={12} color="#10B981" />} label="PRESENT" size="small" sx={{ bgcolor: "rgba(16, 185, 129, 0.15)", color: "success.main", fontWeight: 700, height: 22 }} />
                      ) : (
                        <Chip icon={<XCircle size={12} color="#F43F5E" />} label="MISSING" size="small" sx={{ bgcolor: "rgba(244, 63, 94, 0.15)", color: "error.light", fontWeight: 700, height: 22 }} />
                      )}
                    </Box>
                  ))}
                </Box>
              </Card>
            </Grid>
          </Grid>
        </Box>
      )}
    </Box>
  );
};
