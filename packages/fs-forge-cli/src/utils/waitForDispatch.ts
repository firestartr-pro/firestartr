import {
  DEFAULT_TIMEOUT_MS,
  pollDispatchedRun,
} from '../claims/workflowRun.js';

import type { GitHubApi, RepoRef } from '../github/api.js';
import type { PollOptions, RunOutcome } from '../claims/workflowRun.js';
import type { WorkflowDispatch } from '../claims/claimsRepo.js';

export interface DispatchPresentation {
  isTty: boolean;
  stderr: (line: string) => void;
  stdout: (line: string) => void;
}

export class DispatchTimeoutError extends Error {
  readonly runUrl?: string;

  constructor(message: string, runUrl?: string) {
    super(message);
    this.name = 'DispatchTimeoutError';
    this.runUrl = runUrl;
  }
}

export interface WaitForDispatchOptions {
  noWait?: boolean;
  claimType: string;
  claimName: string;
  /** Gerund shown while the run is in progress, e.g. `Provisioning`. */
  label?: string;
  /** Verb used in outcome messages, e.g. `Provision`; never derived from `label`. */
  action?: string;
  /** Extra JSON keys reported with every outcome, e.g. the audit issue. */
  extra?: Record<string, unknown>;
  presentation?: Partial<DispatchPresentation>;
  pollOptions?: Partial<PollOptions>;
}

function defaultPresentation(): DispatchPresentation {
  return {
    isTty: Boolean(process.stderr.isTTY),
    stderr: (line) => process.stderr.write(line),
    stdout: (line) => process.stdout.write(line),
  };
}

/**
 * Presents a dispatched workflow run and resolves to its URL. The strings and
 * JSON payloads match the pre-refactor CLI byte for byte; the polling and the
 * result semantics live in `pollDispatchedRun`.
 */
export async function waitForDispatch(
  api: GitHubApi,
  ref: RepoRef,
  dispatchResult: WorkflowDispatch,
  options: WaitForDispatchOptions,
): Promise<string> {
  const label = options.label ?? 'Provisioning';
  const action = options.action ?? 'Provision';
  const presentation: DispatchPresentation = {
    ...defaultPresentation(),
    ...options.presentation,
  };
  const timeoutMs = options.pollOptions?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  if (options.noWait) {
    presentation.stderr(
      `${action} workflow dispatched (no-wait): ${dispatchResult.url}\n`,
    );
    if (
      !presentation.isTty &&
      Object.values(options.extra ?? {}).some((value) => value !== undefined)
    ) {
      presentation.stdout(
        `${JSON.stringify({
          status: 'dispatched',
          url: dispatchResult.url,
          claimType: options.claimType,
          claimName: options.claimName,
          ...options.extra,
        })}\n`,
      );
    }
    return dispatchResult.url;
  }

  presentation.stderr(`${label}...\n`);

  let outcome: RunOutcome;
  try {
    outcome = await pollDispatchedRun(api, ref, {
      correlationId: dispatchResult.correlationId,
      workflowId: dispatchResult.workflowId,
      branch: dispatchResult.branch,
      ...options.pollOptions,
      onStatus: (status) => {
        if (presentation.isTty) {
          presentation.stderr(`\r\x1b[K${label}... ${status}`);
        }
        options.pollOptions?.onStatus?.(status);
      },
    });
  } catch (error) {
    throw waitFailure(error, action, presentation);
  }

  if (outcome.status === 'run_not_found') {
    const message = `Workflow run not found. Check ${ref.owner}/${ref.repo}/actions`;
    if (presentation.isTty) {
      presentation.stderr(`${message}\n`);
    } else {
      presentation.stdout(
        `${JSON.stringify({
          status: 'error',
          reason: 'run_not_found',
          url: `https://github.com/${ref.owner}/${ref.repo}/actions/workflows/${dispatchResult.workflowId}`,
          claimType: options.claimType,
          claimName: options.claimName,
          ...options.extra,
        })}\n`,
      );
    }
    throw waitFailure(new Error(message), action, presentation);
  }

  if (outcome.status === 'timeout') {
    const message = `Workflow timed out after ${timeoutMs / 1000}s`;
    if (presentation.isTty) {
      presentation.stderr(`${message}\n`);
    } else {
      const payload: Record<string, unknown> = {
        status: 'timeout',
        claimType: options.claimType,
        claimName: options.claimName,
        ...options.extra,
      };
      if (outcome.runUrl) payload.runUrl = outcome.runUrl;
      presentation.stdout(`${JSON.stringify(payload)}\n`);
    }
    if (presentation.isTty) {
      presentation.stderr('\n');
    }
    throw new DispatchTimeoutError(
      `${action} wait failed: ${message}`,
      outcome.runUrl,
    );
  }

  if (presentation.isTty) {
    const mark = outcome.conclusion === 'success' ? '✓' : '✗';
    presentation.stderr(`\r\x1b[K${label}... ${outcome.conclusion} ${mark}\n`);
  } else {
    presentation.stdout(
      `${JSON.stringify({
        status: outcome.status,
        runUrl: outcome.runUrl,
        runId: outcome.runId,
        claimType: options.claimType,
        claimName: options.claimName,
        conclusion: outcome.conclusion,
        ...options.extra,
      })}\n`,
    );
  }

  if (outcome.status !== 'ok') {
    throw waitFailure(
      new Error(`${action} failed (${outcome.conclusion}): ${outcome.runUrl}`),
      action,
      presentation,
      { extraNewline: false },
    );
  }
  return outcome.runUrl;
}

/**
 * Wraps a failure in the caller's `wait failed` message. Failures that ended
 * inside the poller kept an extra trailing newline on a TTY; a completed
 * non-success run did not.
 */
function waitFailure(
  error: unknown,
  action: string,
  presentation: DispatchPresentation,
  options: { extraNewline?: boolean } = {},
): unknown {
  if ((options.extraNewline ?? true) && presentation.isTty) {
    presentation.stderr('\n');
  }
  if (error instanceof Error) {
    return new Error(`${action} wait failed: ${error.message}`);
  }
  return error;
}
