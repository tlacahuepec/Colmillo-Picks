/**
 * Single exit point for unexpected UI failures (render errors, unhandled root errors). Forward these to an
 * error tracker here if one is adopted; nothing else in the app should need to change.
 */
export function reportUiError(error: unknown, info?: { componentStack?: string | null }): void {
  console.error("[ui] unexpected error", error, info?.componentStack ?? "");
}
