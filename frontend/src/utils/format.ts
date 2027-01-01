/** Shown wherever a value is missing or unusable, so the UI never prints "NaN" or "Invalid Date". */
export const EMPTY_VALUE = "—";

type DateInput = string | number | Date | null | undefined;

/** Parses a timestamp, returning null instead of an Invalid Date. */
export function parseDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Short local date and time, e.g. "Sep 13, 4:30 PM"; follows the viewer's locale and clock style. */
export function formatDateTime(value: DateInput, fallback: string = EMPTY_VALUE): string {
  const date = parseDate(value);
  if (!date) return fallback;
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** Local time of day, e.g. "4:30:12 PM". */
export function formatTime(value: DateInput, fallback: string = EMPTY_VALUE): string {
  const date = parseDate(value);
  return date ? date.toLocaleTimeString() : fallback;
}

export function formatNumber(value: number | null | undefined, digits = 0, fallback: string = EMPTY_VALUE): string {
  return typeof value === "number" && Number.isFinite(value) ? value.toFixed(digits) : fallback;
}

/** Formats a 0-1 ratio as a percentage. */
export function formatPercent(ratio: number | null | undefined, digits = 1, fallback: string = EMPTY_VALUE): string {
  return typeof ratio === "number" && Number.isFinite(ratio) ? `${(ratio * 100).toFixed(digits)}%` : fallback;
}

export function formatDuration(milliseconds: number | null | undefined, fallback: string = EMPTY_VALUE): string {
  return typeof milliseconds === "number" && Number.isFinite(milliseconds)
    ? `${Math.round(milliseconds).toLocaleString()} ms`
    : fallback;
}
