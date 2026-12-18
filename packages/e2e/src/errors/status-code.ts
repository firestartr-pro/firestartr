export type StatusCodeError = {
  status?: number;
  statusCode?: number;
  code?: number;
};

// Only valid HTTP status numbers are status codes. Node network errors carry a
// string errno in `code` (e.g. 'ECONNRESET'), and DOMException carries legacy
// numeric codes (e.g. 20 for AbortError), which must fall through to network
// classification instead of being read as a status.
export function getStatusCode(
  error: StatusCodeError | undefined,
): number | undefined {
  const candidates = [error?.code, error?.status, error?.statusCode];
  return candidates.find(
    (value): value is number =>
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= 100 &&
      value <= 599,
  );
}
