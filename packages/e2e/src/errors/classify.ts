import { getStatusCode, type StatusCodeError } from './status-code';

export type ErrorClass = 'gone' | 'transient' | 'auth' | 'fatal';

// Marks a wrapper that must stay fatal regardless of its status or message.
export const FATAL_ERROR = Symbol('fatalError');

const GONE_STATUS_CODES = new Set([404, 410]);
// Status codes that are always treated as transient (excluding 5xx, which is
// handled by the >= 500 check below).
const TRANSIENT_STATUS_CODES = new Set([408, 429]);

// Matches network-layer errors that arrive without an HTTP status code.
const NETWORK_ERROR_REGEX =
  /(http request failed|fetch failed|econnreset|econnrefused|etimedout|enotfound|eai_again|socket hang up|network|timeout)/i;

// AbortError has no network message in every runtime; match its name too.
const TRANSIENT_ERROR_NAMES = new Set(['AbortError']);

// Bound how far we follow `cause` chains so a cyclic or deep chain cannot loop.
const MAX_CAUSE_DEPTH = 5;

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

function getErrorName(err: unknown): string | undefined {
  if (err instanceof Error) {
    return err.name;
  }

  if (typeof err === 'object' && err !== null && 'name' in err) {
    return String((err as { name?: unknown }).name);
  }

  return undefined;
}

function getErrorCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null || !('code' in err)) {
    return undefined;
  }

  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

function getCause(err: unknown): unknown {
  if (typeof err === 'object' && err !== null && 'cause' in err) {
    return (err as { cause?: unknown }).cause;
  }

  return undefined;
}

function isExplicitlyFatal(err: unknown): boolean {
  return Boolean(
    typeof err === 'object' &&
    err !== null &&
    (err as Record<PropertyKey, unknown>)[FATAL_ERROR],
  );
}

function collectCauseChain(err: unknown): unknown[] {
  const chain: unknown[] = [];
  let current: unknown = err;

  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth += 1) {
    if (current === undefined || current === null) break;
    chain.push(current);
    const next = getCause(current);
    if (next === current || chain.includes(next)) break;
    current = next;
  }

  return chain;
}

// Classifies one error into the shared vocabulary used by every e2e wait:
//   - gone:      404 or 410 (the resource is absent)
//   - transient: 429, 408, 5xx, network errors, GitHub secondary rate limits
//   - auth:      401 (refresh the client and retry)
//   - fatal:     anything else
export function classifyError(err: unknown): ErrorClass {
  const chain = collectCauseChain(err);

  if (chain.some(isExplicitlyFatal)) return 'fatal';

  for (const entry of chain) {
    const statusCode = getStatusCode(entry as StatusCodeError);
    if (statusCode === undefined) continue;

    if (GONE_STATUS_CODES.has(statusCode)) return 'gone';
    if (statusCode === 401) return 'auth';
    if (statusCode >= 500 || TRANSIENT_STATUS_CODES.has(statusCode)) {
      return 'transient';
    }
    if (
      statusCode === 403 &&
      GITHUB_RATE_LIMIT_REGEX.test(getErrorMessage(entry))
    ) {
      return 'transient';
    }
    return 'fatal';
  }

  const transient = chain.some((entry) => {
    const name = getErrorName(entry);
    if (name !== undefined && TRANSIENT_ERROR_NAMES.has(name)) return true;
    const code = getErrorCode(entry);
    return (
      NETWORK_ERROR_REGEX.test(getErrorMessage(entry)) ||
      (code !== undefined && NETWORK_ERROR_REGEX.test(code))
    );
  });

  return transient ? 'transient' : 'fatal';
}
