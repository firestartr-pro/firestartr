import { getStatusCode, type StatusCodeError } from './status-code';

export type ErrorClass = 'gone' | 'transient' | 'auth' | 'fatal';

const GONE_STATUS_CODES = new Set([404, 410]);
// Status codes that are always treated as transient (excluding 5xx, which is
// handled by the >= 500 check below).
const TRANSIENT_STATUS_CODES = new Set([408, 429]);

// Matches network-layer errors that arrive without an HTTP status code.
const NETWORK_ERROR_REGEX =
  /(http request failed|econnreset|etimedout|enotfound|eai_again|socket hang up|network|timeout)/i;

// GitHub signals secondary rate limits with a 403 whose body asks the caller to
// wait. The primary-quota message is included so GitHub waits can reuse the
// classifier.
const GITHUB_RATE_LIMIT_REGEX =
  /(secondary rate limit|api rate limit exceeded|please wait a few minutes before you try again|abuse detection)/i;

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message;
  }

  if (typeof err === 'object' && err !== null && 'message' in err) {
    return String((err as { message?: unknown }).message);
  }

  return String(err);
}

// Classifies one error into the shared vocabulary used by every e2e wait:
//   - gone:      404 or 410 (the resource is absent)
//   - transient: 429, 408, 5xx, network errors, GitHub secondary rate limits
//   - auth:      401 (refresh the client and retry)
//   - fatal:     anything else
export function classifyError(err: unknown): ErrorClass {
  const statusCode = getStatusCode(err as StatusCodeError);
  if (statusCode !== undefined) {
    if (GONE_STATUS_CODES.has(statusCode)) return 'gone';
    if (statusCode === 401) return 'auth';
    if (statusCode >= 500 || TRANSIENT_STATUS_CODES.has(statusCode)) {
      return 'transient';
    }
    if (
      statusCode === 403 &&
      GITHUB_RATE_LIMIT_REGEX.test(getErrorMessage(err))
    ) {
      return 'transient';
    }
    return 'fatal';
  }

  return NETWORK_ERROR_REGEX.test(getErrorMessage(err)) ? 'transient' : 'fatal';
}
