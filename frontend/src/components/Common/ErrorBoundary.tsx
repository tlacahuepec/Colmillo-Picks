import React from "react";
import { Alert, AlertTitle, Box, Button, Typography } from "@mui/material";
import { reloadPage } from "../../utils/browser";

const CHUNK_LOAD_FAILURE = /dynamically imported module|Importing a module script failed|Loading chunk/i;

/** True when a lazily loaded code chunk is gone, which normally means a newer version was deployed. */
export function isChunkLoadError(error: unknown): boolean {
  return error instanceof Error && CHUNK_LOAD_FAILURE.test(error.message);
}

const changed = (previous: readonly unknown[] = [], next: readonly unknown[] = []) =>
  previous.length !== next.length || previous.some((value, index) => !Object.is(value, next[index]));

interface ErrorBoundaryProps {
  children: React.ReactNode;
  /** Names what failed in the fallback, e.g. the page title. */
  label?: string;
  /** A displayed error is cleared when any of these values change, e.g. the user opens another page. */
  resetKeys?: readonly unknown[];
  onError?: (error: Error, info: React.ErrorInfo) => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Keeps a render failure inside one area of the UI instead of blanking the whole application. */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    this.props.onError?.(error, info);
  }

  componentDidUpdate(previous: ErrorBoundaryProps) {
    if (this.state.error && changed(previous.resetKeys, this.props.resetKeys)) {
      this.reset();
    }
  }

  private reset = () => this.setState({ error: null });

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    const outdated = isChunkLoadError(error);
    return (
      <Box sx={{ py: 3 }}>
        <Alert
          severity="error"
          action={
            <Box sx={{ display: "flex", gap: 1 }}>
              {!outdated && (
                <Button color="inherit" size="small" onClick={this.reset}>
                  Try again
                </Button>
              )}
              <Button color="inherit" size="small" onClick={reloadPage}>
                Reload page
              </Button>
            </Box>
          }
        >
          <AlertTitle>
            {outdated ? "A new version of Colmillo-Picks is available" : `${this.props.label ?? "This page"} ran into a problem`}
          </AlertTitle>
          {outdated
            ? "Reload the page to load the latest version."
            : "Your saved drafts are safe. Try again, or reload the page if the problem continues."}
          {!outdated && (
            <Typography variant="caption" component="p" sx={{ mt: 1, fontFamily: "monospace", wordBreak: "break-word" }}>
              {error.message}
            </Typography>
          )}
        </Alert>
      </Box>
    );
  }
}
