import React from "react";
import ReactDOM from "react-dom/client";
import { ThemeProvider } from "@mui/material/styles";
import CssBaseline from "@mui/material/CssBaseline";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { darkTheme } from "./theme/theme";
import App from "./App";
import { ErrorBoundary } from "./components/Common/ErrorBoundary";
import { reportUiError } from "./utils/reportError";
import "./index.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      staleTime: 30000,
    },
  },
});

// React 19 root hooks: one place sees every render failure, whether an error boundary caught it or not.
ReactDOM.createRoot(document.getElementById("root") as HTMLElement, {
  onCaughtError: (error, info) => reportUiError(error, info),
  onUncaughtError: (error, info) => reportUiError(error, info),
  onRecoverableError: (error, info) => reportUiError(error, info),
}).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider theme={darkTheme}>
        <CssBaseline />
        <ErrorBoundary label="Colmillo-Picks">
          <App />
        </ErrorBoundary>
      </ThemeProvider>
    </QueryClientProvider>
  </React.StrictMode>
);
