export type ApiErrorKind = "http" | "network" | "timeout" | "parse";

/** A failed API call, structured so the UI can react to rejected credentials, rate limits or lost connectivity. */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  /** HTTP status code, or 0 when no response was received. */
  readonly status: number;
  readonly retryAfterSeconds?: number;

  constructor(
    message: string,
    details: { kind: ApiErrorKind; status?: number; retryAfterSeconds?: number; cause?: unknown }
  ) {
    super(message, { cause: details.cause });
    this.name = "ApiError";
    this.kind = details.kind;
    this.status = details.status ?? 0;
    this.retryAfterSeconds = details.retryAfterSeconds;
  }
}

/** True when the API rejected the request because the API key is missing or wrong. */
export function isAuthError(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.status === 403);
}
