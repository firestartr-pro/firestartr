import type { CheckRunSummary, GitHubApi, RepoRef } from '../github/api.js';

export interface CheckRunResult {
  name: string;
  conclusion: string | null;
  status: string;
  output: CheckRunOutput;
  htmlUrl: string | null;
}

export interface CheckRunOutput {
  title: string | null;
  summary: string;
  text: string | null;
}

export interface CheckRunAnnotation {
  path: string;
  startLine: number;
  endLine: number;
  annotationLevel: string;
  message: string;
  title: string | null;
}

export interface AggregatedCheckResult {
  overallConclusion: string;
  checkRuns: CheckRunResult[];
  perCrStatus: Map<string, CrCheckStatus>;
}

export interface CrCheckStatus {
  crName: string;
  conclusion: string;
  summary: string;
  annotations: CheckRunAnnotation[];
}

export interface WatchCheckOptions {
  timeoutMs?: number;
  pollIntervalMs?: number;
  waitForRegistration?: boolean;
  /**
   * Called after every poll that still has unfinished runs, and once more at
   * the deadline (`timedOut`), before `settleWhen` is asked. For progress output.
   */
  onPoll?: (checkRuns: CheckRunSummary[], timedOut: boolean) => Promise<void>;
  /**
   * Return true to decide now from the runs that already completed: the
   * result's `checkRuns` then leave the unfinished ones out. Asked after
   * `onPoll`, and once more at the deadline.
   */
  settleWhen?: (checkRuns: CheckRunSummary[]) => boolean;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_TIMEOUT_MS = 30 * 60 * 1000;
const DEFAULT_POLL_INTERVAL_MS = 10_000;

export async function watchCheckRuns(
  api: GitHubApi,
  ref: RepoRef,
  prNumber: number,
  options: WatchCheckOptions = {},
): Promise<AggregatedCheckResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const now = options.now ?? Date.now;
  const sleepFn = options.sleep ?? sleep;
  const deadline = now() + timeoutMs;

  while (now() < deadline) {
    const checkRuns = await api.listCheckRunsForPullRequest(ref, prNumber);
    const allCompleted =
      (!options.waitForRegistration || checkRuns.length > 0) &&
      checkRuns.every(isCompleted);

    if (allCompleted) {
      return aggregateResults(checkRuns);
    }

    await options.onPoll?.(checkRuns, false);
    if (options.settleWhen?.(checkRuns)) {
      return aggregateResults(checkRuns.filter(isCompleted));
    }

    await sleepFn(pollIntervalMs);
  }

  const checkRuns = await api.listCheckRunsForPullRequest(ref, prNumber);
  await options.onPoll?.(checkRuns, true);
  if (options.settleWhen?.(checkRuns)) {
    return aggregateResults(checkRuns.filter(isCompleted));
  }
  const aggregated = aggregateResults(checkRuns);
  aggregated.overallConclusion = 'timeout';
  return aggregated;
}

function isCompleted(checkRun: CheckRunSummary): boolean {
  return checkRun.status === 'completed';
}

// Assumption: the reconciliation that applies a merged wet PR reports a check
// run whose name has the word "apply" (`apply`, `<claim> - apply`).
const APPLY_CHECK = /\bapply\b/i;

/**
 * Whether the completed runs of a merged PR already give a verdict: one of them
 * is a failure, or every apply run has completed (and, the first case being
 * ruled out, none failed). Slower runs after the apply (for example
 * `synth`) then change nothing the user needs to wait for. A wet PR can hold
 * several resources, each with its own apply, so one finished apply is not
 * enough while another is still running. A PR with no completed run, or with
 * no apply registered yet, has no verdict.
 */
export function isSettledAfterMerge(checkRuns: CheckRunSummary[]): boolean {
  const completed = checkRuns.filter(isCompleted);
  if (completed.length === 0) return false;
  if (aggregateResults(completed).overallConclusion !== 'success') return true;
  const applies = checkRuns.filter((cr) => APPLY_CHECK.test(cr.name));
  return applies.length > 0 && applies.every(isCompleted);
}

export async function pointInTimeCheck(
  api: GitHubApi,
  ref: RepoRef,
  prNumber: number,
): Promise<AggregatedCheckResult> {
  const checkRuns = await api.listCheckRunsForPullRequest(ref, prNumber);
  return aggregateResults(checkRuns);
}

function aggregateResults(checkRuns: CheckRunSummary[]): AggregatedCheckResult {
  const results: CheckRunResult[] = checkRuns.map((cr) => ({
    name: cr.name,
    conclusion: cr.conclusion,
    status: cr.status,
    output: cr.output,
    htmlUrl: cr.htmlUrl,
  }));

  const overallConclusion = deriveOverallConclusion(results);
  const perCrStatus = extractPerCrStatus(results);

  return { overallConclusion, checkRuns: results, perCrStatus };
}

function deriveOverallConclusion(checkRuns: CheckRunResult[]): string {
  if (checkRuns.length === 0) return 'no_checks';

  const conclusions = checkRuns.map((cr) => cr.conclusion ?? cr.status);

  if (conclusions.every((c) => c === 'success')) return 'success';
  if (conclusions.some((c) => c === 'failure')) return 'failure';
  if (conclusions.some((c) => c === 'cancelled')) return 'cancelled';
  if (conclusions.some((c) => c === 'timed_out')) return 'timed_out';
  if (conclusions.some((c) => c === 'action_required'))
    return 'action_required';
  if (conclusions.some((c) => c === 'stale')) return 'stale';

  return checkRuns.some((cr) => cr.status !== 'completed')
    ? 'pending'
    : 'success';
}

function extractPerCrStatus(
  checkRuns: CheckRunResult[],
): Map<string, CrCheckStatus> {
  const perCr = new Map<string, CrCheckStatus>();

  for (const cr of checkRuns) {
    const names = parseCrNamesFromSummary(cr.output.summary);
    for (const crName of names) {
      const existing = perCr.get(crName);
      if (!existing) {
        perCr.set(crName, {
          crName,
          conclusion: cr.conclusion ?? cr.status,
          summary: cr.output.summary,
          annotations: [],
        });
      }
    }
  }

  return perCr;
}

export function parseCrNamesFromSummary(summary: string): string[] {
  const crNames: string[] = [];
  const lines = summary.split('\n');
  for (const line of lines) {
    const match = line.match(
      /^(\w[\w./-]+)\s*[:]\s*(success|failure|skipped|pending)/i,
    );
    if (match) {
      crNames.push(match[1]);
    }
  }
  return crNames;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
