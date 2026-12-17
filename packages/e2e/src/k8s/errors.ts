import type { K8sApiError } from './types';
import { FATAL_ERROR } from '../errors/classify';
import { getStatusCode } from '../errors/status-code';

// Format a Kubernetes API error into a readable string.
export function formatK8sError(error: K8sApiError): string {
  const status = getStatusCode(error);
  const message = error?.message ?? 'Unknown error';
  let body: unknown;
  if (typeof error?.body === 'string') {
    try {
      body = JSON.parse(error.body);
    } catch {
      body = error.body;
    }
  } else {
    body = error?.body;
  }
  const bodyText = body !== undefined ? ` body=${JSON.stringify(body)}` : '';

  return `status=${status ?? 'unknown'} message=${message}${bodyText}`;
}

// Wrap a fatal error with wait context while preserving its HTTP status and
// marking it explicitly fatal so the shared error classifier keeps seeing it as
// fatal regardless of the status or message.
export function wrapFatalK8sError(message: string, error: unknown): Error {
  const wrapped = new Error(message);
  const status = getStatusCode(error as K8sApiError);
  if (status !== undefined) {
    Object.assign(wrapped, { status });
  }
  Object.assign(wrapped, { [FATAL_ERROR]: true });
  return wrapped;
}
