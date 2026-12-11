import log from '../logger';
import { withApiSlot } from './api-read-limiter';

// Failures where the request may not have reached the API server, or the
// connection broke: safe to retry an idempotent request.
const TRANSIENT_NETWORK_CODES = new Set([
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE',
  'EAI_AGAIN',
]);

// Failures before the request was sent: safe to retry any request, a create
// included.
const CONNECT_PHASE_CODES = new Set([
  'UND_ERR_CONNECT_TIMEOUT',
  'ECONNREFUSED',
  'EAI_AGAIN',
]);

// The API server did not process the request (throttling, cache warming up,
// overload): safe to retry any request.
const RETRYABLE_STATUSES = new Set([429, 503]);

const MAX_ATTEMPTS = 4;
const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 10_000;
// The longest server-requested wait we accept. Longer than this, the caller
// gets the 429/503 back instead of being held up.
const MAX_RETRY_AFTER_MS = 30_000;

let sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Test hook: replace the wait between attempts. */
export function setApiRetrySleepForTesting(fn: (ms: number) => Promise<void>) {
  sleep = fn;
}

export interface ApiCallOptions {
  /**
   * Whether repeating the request is harmless. Defaults to true. Set it to
   * false for creates: they are only retried when the request never left
   * (connect failures) or the server refused it (429/503).
   */
  idempotent?: boolean;
}

/** A response whose body was read while the request held its slot. */
export interface ApiResponse {
  ok: boolean;
  status: number;
  statusText: string;
  headers: Headers;
  text(): Promise<string>;
  json(): Promise<any>;
}

function errorCode(err: any): string | undefined {
  let current = err;

  for (let depth = 0; current && depth < 4; depth++) {
    if (typeof current.code === 'string') return current.code;

    current = current.cause;
  }

  return undefined;
}

/** The delay the server asked for, in ms, or undefined if it gave none. */
function retryAfterMs(headers: any, body: any): number | undefined {
  const header =
    typeof headers?.get === 'function'
      ? headers.get('retry-after')
      : (headers?.['retry-after'] ?? headers?.['Retry-After']);

  if (header !== undefined && header !== null && `${header}`.trim() !== '') {
    const seconds = Number(header);

    if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;

    // Retry-After may also be an HTTP date (RFC 9110 section 10.2.3).
    const date = Date.parse(`${header}`);

    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }

  let parsed = body;

  if (typeof body === 'string') {
    try {
      parsed = JSON.parse(body);
    } catch {
      parsed = undefined;
    }
  }

  const fromBody = Number(parsed?.details?.retryAfterSeconds);

  return Number.isFinite(fromBody) && fromBody > 0
    ? fromBody * 1000
    : undefined;
}

function backoffMs(attempt: number): number {
  const exp = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** (attempt - 1));

  return Math.round(exp * (0.5 + Math.random() * 0.5));
}

interface RetryDecision {
  reason: string;
  delayMs?: number;
}

/**
 * Call `attempt` up to MAX_ATTEMPTS times while `classify` says the outcome is
 * transient. The wait between attempts happens outside any limiter slot.
 */
async function withTransientRetry<T>(
  label: string,
  attempt: () => Promise<T>,
  classify: (outcome: { value?: T; error?: any }) => RetryDecision | null,
): Promise<T> {
  for (let n = 1; ; n++) {
    let value: T | undefined;
    let error: any;
    let failed = false;

    try {
      value = await attempt();
    } catch (err) {
      error = err;
      failed = true;
    }

    const decision = classify(failed ? { error } : { value });

    if (!decision || n >= MAX_ATTEMPTS) {
      if (failed) throw error;

      return value as T;
    }

    const delay = decision.delayMs ?? backoffMs(n);

    log.warn(
      `Kubernetes API call '${label}' failed with ${decision.reason}; retrying in ${delay}ms (attempt ${n + 1}/${MAX_ATTEMPTS}).`,
    );

    await sleep(delay);
  }
}

/**
 * Retry a 429/503 after the delay the server asked for. When that delay is
 * over MAX_RETRY_AFTER_MS, give the response back instead of retrying early.
 */
function retryableStatusDecision(
  status: number,
  headers: any,
  body: any,
): RetryDecision | null {
  if (!RETRYABLE_STATUSES.has(status)) return null;

  const delayMs = retryAfterMs(headers, body);

  if (delayMs !== undefined && delayMs > MAX_RETRY_AFTER_MS) {
    log.warn(
      `Kubernetes API asked to retry after ${delayMs}ms, over the ${MAX_RETRY_AFTER_MS}ms limit; not retrying.`,
    );

    return null;
  }

  return { reason: `HTTP ${status}`, delayMs };
}

function classifyNetworkError(
  err: any,
  idempotent: boolean,
): RetryDecision | null {
  const code = errorCode(err);

  if (!code) return null;

  if (CONNECT_PHASE_CODES.has(code)) return { reason: code };

  if (idempotent && TRANSIENT_NETWORK_CODES.has(code)) return { reason: code };

  return null;
}

function bufferedResponse(res: Response, body: string): ApiResponse {
  return {
    ok: res.ok,
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
    text: async () => body,
    json: async () => JSON.parse(body),
  };
}

/**
 * `fetch` for the Kubernetes API. Takes a limiter slot for the request and
 * reads the whole body before giving it back, so the connection is free when
 * the slot is. Retries transient failures with backoff, outside the slot.
 *
 * Callers keep handling non-2xx responses themselves: after the last attempt
 * a 429/503 is returned like any other status.
 */
export async function apiFetch(
  url: string,
  init: RequestInit = {},
  options: ApiCallOptions = {},
): Promise<ApiResponse> {
  const method = (init.method ?? 'GET').toUpperCase();
  const idempotent = options.idempotent ?? method !== 'POST';
  const label = `${method} ${new URL(url).pathname}`;

  const { response } = await withTransientRetry(
    label,
    () =>
      withApiSlot(async () => {
        const res = await fetch(url, init);
        const body = await res.text();

        return { response: bufferedResponse(res, body), body };
      }),
    ({ value, error }) => {
      if (error) return classifyNetworkError(error, idempotent);

      if (value) {
        return retryableStatusDecision(
          value.response.status,
          value.response.headers,
          value.body,
        );
      }

      return null;
    },
  );

  return response;
}

/**
 * Run one `@kubernetes/client-node` call through the limiter, retrying
 * transient failures. Wrap exactly one API call per invocation.
 */
export async function withK8sApi<T>(
  label: string,
  call: () => Promise<T>,
  options: ApiCallOptions = {},
): Promise<T> {
  const idempotent = options.idempotent ?? true;

  return withTransientRetry(
    label,
    () => withApiSlot(call),
    ({ error }) => {
      if (!error) return null;

      // ApiException carries the HTTP status as a numeric `code`.
      if (typeof error.code === 'number') {
        return retryableStatusDecision(error.code, error.headers, error.body);
      }

      return classifyNetworkError(error, idempotent);
    },
  );
}
