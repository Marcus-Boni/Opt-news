// Typed source health and Retry-After parsing (N-01, X-08, ADR-0019).
// Distinguishes clean empty runs (no_results) from rate limiting (429), missing credentials (401/403),
// exhausted credits (402), layout/schema changes (schema_drift), timeouts and unreachable hosts.
import type { SourceHealthState } from "@optnews/contracts";

/** Severity priority when multiple failures occur during one source collection. Lower = more actionable. */
export const FAILURE_SPECIFICITY: Record<SourceHealthState, number> = {
  auth_failed: 0,
  payment_required: 1,
  rate_limited: 2,
  schema_drift: 3,
  timeout: 4,
  unreachable: 5,
  error: 6,
  partial: 7,
  no_results: 8,
  ok: 9,
  idle: 10,
};

/** Raised when a source returned HTTP 200 but its markup or JSON envelope no longer matches expectations. */
export class SchemaDriftError extends Error {
  override name = "SchemaDriftError";
}

/** Raised when an opt-in BYOK connector lacks required server environment credentials. */
export class MissingCredentialError extends Error {
  override name = "MissingCredentialError";
}

/** Raised by guardedFetch on non-200 HTTP responses with structured status and optional Retry-After delay. */
export class FetchHttpError extends Error {
  override name = "FetchHttpError";
  readonly status: number;
  readonly retryAfterMs: number | null;
  readonly healthState: SourceHealthState;

  constructor(message: string, status: number, retryAfterMs: number | null = null) {
    super(message);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.healthState = healthStateForStatus(status);
  }
}

export function healthStateForStatus(status: number): SourceHealthState {
  if (status === 429) return "rate_limited";
  if (status === 401 || status === 403) return "auth_failed";
  if (status === 402) return "payment_required";
  if (status === 408 || status === 504) return "timeout";
  if (status >= 500) return "unreachable";
  return "error";
}

const EPOCH_RESET_THRESHOLD = 100_000_000;
const RFC850_DATE = /^[A-Za-z]+, \d{2}-[A-Za-z]{3}-\d{2} \d{2}:\d{2}:\d{2} GMT$/;

type HeaderBag = Headers | Record<string, string | string[] | undefined>;

function readHeader(headers: HeaderBag, name: string): string | null {
  if (headers instanceof Headers) return headers.get(name);
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== target || v == null) continue;
    return Array.isArray(v) ? (v[0] ?? null) : v;
  }
  return null;
}

/**
 * Parses Retry-After (seconds, milliseconds header, RFC 7231/850/asctime HTTP-date) and rate-limit reset headers
 * (`x-rate-limit-retry-after-seconds`, `x-ratelimit-reset` as delta-seconds or Unix epoch).
 * Returns delay in milliseconds clamped to `maxMs`, or null when no valid positive delay is present.
 */
export function parseRetryAfter(headers: HeaderBag, nowMs = Date.now(), maxMs = 300_000): number | null {
  const msRaw = readHeader(headers, "retry-after-ms");
  if (msRaw !== null) {
    const ms = Number(msRaw.trim());
    if (Number.isFinite(ms) && ms > 0) return Math.min(Math.round(ms), maxMs);
  }

  for (const name of ["retry-after", "x-rate-limit-retry-after-seconds", "x-ratelimit-reset"] as const) {
    const raw = readHeader(headers, name);
    if (!raw) continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;

    const num = Number(trimmed);
    if (Number.isFinite(num)) {
      const seconds = num >= EPOCH_RESET_THRESHOLD ? num - nowMs / 1000 : num;
      if (seconds > 0) return Math.min(Math.round(seconds * 1000), maxMs);
      continue;
    }

    if (name !== "retry-after") continue;
    // RFC 9110 §5.6.7: HTTP-date is always GMT/UTC, including obsolete asctime strings without a zone suffix.
    const dateInput = /gmt|utc|[+-]\d{2}:?\d{2}$/i.test(trimmed) ? trimmed : `${trimmed} GMT`;
    let parsed = Date.parse(dateInput);
    if (!Number.isFinite(parsed)) continue;
    if (RFC850_DATE.test(trimmed)) {
      // RFC 9110 §5.6.7 rolling 50-year window for two-digit years.
      const d = new Date(parsed);
      const currentYear = new Date(nowMs).getUTCFullYear();
      const limitYear = currentYear + 50;
      let year = limitYear - ((limitYear - d.getUTCFullYear()) % 100);
      if (year > limitYear) year -= 100;
      d.setUTCFullYear(year);
      parsed = d.getTime();
    }
    const delta = parsed - nowMs;
    if (delta > 0) return Math.min(Math.round(delta), maxMs);
  }
  return null;
}

export function classifySourceError(error: unknown): {
  state: SourceHealthState;
  retryAfterMs: number | null;
  message: string;
} {
  const message = String(error instanceof Error ? error.message : error).slice(0, 500);
  if (error instanceof FetchHttpError) {
    return { state: error.healthState, retryAfterMs: error.retryAfterMs, message };
  }
  if (error instanceof MissingCredentialError) {
    return { state: "auth_failed", retryAfterMs: null, message };
  }
  if (error instanceof SchemaDriftError) {
    return { state: "schema_drift", retryAfterMs: null, message };
  }
  if (error instanceof Error) {
    if (error.name === "TimeoutError" || error.name === "AbortError" || /timed? ?out|aborted/i.test(message)) {
      return { state: "timeout", retryAfterMs: null, message };
    }
    if (
      error.name === "FetchBlocked" ||
      /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET|EHOSTUNREACH|ETIMEDOUT|fetch failed/i.test(message)
    ) {
      return { state: "unreachable", retryAfterMs: null, message };
    }
    if (/não é RSS nem Atom|nenhum link de artigo|JSON inválido|formato inesperado/i.test(message)) {
      return { state: "schema_drift", retryAfterMs: null, message };
    }
  }
  return { state: "error", retryAfterMs: null, message };
}
