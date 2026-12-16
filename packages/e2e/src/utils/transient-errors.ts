import { classifyError } from '../errors/classify';

// Returns true when an error is a transient infrastructure failure that callers
// should retry. Thin wrapper over the shared error classifier so existing
// callers (GitHub waits, cleanup) keep working while the classifier is adopted.
export function isTransientError(err: unknown): boolean {
  return classifyError(err) === 'transient';
}
