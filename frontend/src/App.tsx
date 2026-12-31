import React, { useState, useEffect } from "react";
import { AppShell } from "./components/Layout/AppShell";
import { GeneratePage } from "./pages/GeneratePage";
import { HistoryPage } from "./pages/HistoryPage";
import { BestTodayPage } from "./pages/BestTodayPage";
import { GroundingAuditPage } from "./pages/GroundingAuditPage";
import { DiagnosticsPage } from "./pages/DiagnosticsPage";
import { CatalogPage } from "./pages/CatalogPage";
import { ErrorBoundary } from "./components/Common/ErrorBoundary";
import { NAV_ITEMS, isTab, parseLocationHash, type TabType } from "./navigation";
import { reportUiError } from "./utils/reportError";

export const App: React.FC = () => {
  const [currentTab, setCurrentTab] = useState<TabType>(() => parseLocationHash(window.location.hash).tab);
  const [targetDiagnosticOpId, setTargetDiagnosticOpId] = useState<string | undefined>(
    () => parseLocationHash(window.location.hash).operationId
  );

  useEffect(() => {
    const handleHashChange = () => {
      const location = parseLocationHash(window.location.hash);
      setCurrentTab(location.tab);
      setTargetDiagnosticOpId(location.operationId);
    };
    window.addEventListener("hashchange", handleHashChange);
    return () => window.removeEventListener("hashchange", handleHashChange);
  }, []);

  const handleTabChange = (newTab: string) => {
    if (isTab(newTab)) {
      setCurrentTab(newTab);
      window.location.hash = newTab;
    }
  };

  const navigateToDiagnostics = (opId: string) => {
    setTargetDiagnosticOpId(opId);
    setCurrentTab("diagnostics");
    window.location.hash = `diagnostics?operation=${encodeURIComponent(opId)}`;
  };

  const renderPage = () => {
    switch (currentTab) {
      case "generate":
        return <GeneratePage onNavigateToDiagnostics={navigateToDiagnostics} />;
      case "history":
        return <HistoryPage onNavigateToDiagnostics={navigateToDiagnostics} />;
      case "slate":
        return <BestTodayPage onNavigateToDiagnostics={navigateToDiagnostics} />;
      case "grounding":
        return <GroundingAuditPage />;
      case "diagnostics":
        return <DiagnosticsPage initialOperationId={targetDiagnosticOpId} />;
      case "catalog":
        return <CatalogPage />;
    }
  };

  const pageLabel = NAV_ITEMS.find((item) => item.value === currentTab)?.label ?? "Colmillo-Picks";

  return (
    <AppShell currentTab={currentTab} onTabChange={handleTabChange}>
      {/* React 19 hoists this into <head>, so each page is distinguishable in tabs, history and screen readers. */}
      <title>{`${pageLabel} · Colmillo-Picks`}</title>
      <ErrorBoundary label={pageLabel} resetKeys={[currentTab]} onError={reportUiError}>
        {renderPage()}
      </ErrorBoundary>
    </AppShell>
  );
};

export default App;
