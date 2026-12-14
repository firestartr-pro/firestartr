let startedAt: number | undefined;

/** Called from the `prerun` hook, once per process. */
export function markStart(now: number = Date.now()): void {
  if (startedAt === undefined) startedAt = now;
}

/** Start/end of the run, in milliseconds since the Unix epoch. */
export function runTiming(now: number = Date.now()): {
  startedAt: number;
  finishedAt: number;
} {
  const start = startedAt ?? now;
  return { startedAt: start, finishedAt: Math.max(now, start) };
}
