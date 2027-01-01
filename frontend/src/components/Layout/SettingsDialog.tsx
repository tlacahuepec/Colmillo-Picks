import React, { useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  TextField,
  Typography,
} from "@mui/material";
import { Eye, EyeOff } from "../Common/icons";
import { loadConnectionSettings, saveConnectionSettings, validateApiUrl } from "../../api/connectionSettings";
import { clearAllPageDrafts } from "../../state/pageDrafts";
import { reloadPage } from "../../utils/browser";

const FORM_ID = "connection-settings-form";
const DESCRIPTION_ID = "connection-settings-description";
const STORAGE_BLOCKED_MESSAGE =
  "These settings could not be saved because the browser blocked site storage. Allow site data for this page and try again.";

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
}

export const SettingsDialog: React.FC<SettingsDialogProps> = ({ open, onClose }) => {
  const [apiUrl, setApiUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmingClear, setConfirmingClear] = useState(false);

  // Every opening starts from what is actually saved, so cancelled edits never linger.
  useEffect(() => {
    if (!open) return;
    const saved = loadConnectionSettings();
    setApiUrl(saved.apiUrl);
    setApiKey(saved.apiKey);
    setShowKey(false);
    setUrlError(null);
    setSaveError(null);
    setConfirmingClear(false);
  }, [open]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const invalidUrl = validateApiUrl(apiUrl.trim());
    setUrlError(invalidUrl);
    setSaveError(null);
    if (invalidUrl) return;

    if (!saveConnectionSettings({ apiUrl, apiKey })) {
      setSaveError(STORAGE_BLOCKED_MESSAGE);
      return;
    }
    // Pages hold data fetched with the old credentials, so reconnecting starts from a clean load.
    reloadPage();
  };

  const handleClearDrafts = () => {
    clearAllPageDrafts();
    reloadPage();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      aria-describedby={DESCRIPTION_ID}
      PaperProps={{ sx: { bgcolor: "#0D1322", p: 1, minWidth: { sm: 400 } } }}
    >
      <DialogTitle sx={{ fontWeight: 700 }}>Connection Settings</DialogTitle>
      <DialogContent>
        <Typography id={DESCRIPTION_ID} variant="body2" sx={{ mb: 2, color: "text.secondary" }}>
          Configure your local Colmillo-Picks API credentials:
        </Typography>
        <Box component="form" id={FORM_ID} onSubmit={handleSubmit} noValidate>
          <TextField
            autoFocus
            fullWidth
            type="url"
            label="API Base URL"
            value={apiUrl}
            onChange={(e) => setApiUrl(e.target.value)}
            placeholder="e.g. http://localhost:8000 (leave empty for default proxy)"
            margin="dense"
            error={Boolean(urlError)}
            helperText={urlError ?? "Direct API endpoint. Defaults to relative proxy /"}
            slotProps={{ htmlInput: { autoComplete: "off", inputMode: "url" } }}
            sx={{ mb: 2 }}
          />
          <TextField
            fullWidth
            type={showKey ? "text" : "password"}
            label="API Key (X-API-Key)"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="e.g. dev-key"
            margin="dense"
            slotProps={{
              htmlInput: { autoComplete: "off", spellCheck: false },
              input: {
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton
                      edge="end"
                      aria-label={showKey ? "Hide API key" : "Show API key"}
                      aria-pressed={showKey}
                      onClick={() => setShowKey((visible) => !visible)}
                    >
                      {showKey ? <EyeOff size={18} /> : <Eye size={18} />}
                    </IconButton>
                  </InputAdornment>
                ),
              },
            }}
          />
        </Box>
        {saveError && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {saveError}
          </Alert>
        )}
        {confirmingClear && (
          <Alert
            severity="warning"
            sx={{ mt: 2 }}
            action={
              <Box sx={{ display: "flex", gap: 1 }}>
                <Button color="inherit" size="small" onClick={handleClearDrafts}>
                  Clear drafts
                </Button>
                <Button color="inherit" size="small" onClick={() => setConfirmingClear(false)}>
                  Keep drafts
                </Button>
              </Box>
            }
          >
            Clear all saved form inputs on this device? This cannot be undone.
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setConfirmingClear(true)} color="warning">
          Clear saved drafts
        </Button>
        <Button onClick={onClose} color="inherit">
          Cancel
        </Button>
        <Button type="submit" form={FORM_ID} variant="contained" color="primary">
          Save & Reconnect
        </Button>
      </DialogActions>
    </Dialog>
  );
};
