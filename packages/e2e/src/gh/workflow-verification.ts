import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import github from 'github';
import type { WorkflowCompletionResult } from 'github';
import { getStatusCode } from '../errors/status-code';
import { resolveE2eFixturesPath } from '../fixtures-path';
import {
  createRetryableError,
  isRetryableError,
  pollUntil,
  retryAsync,
} from '../utils/async-control';
import { isRetryableGitHubError } from './wait';

// =============================================================================
// Workflow-based value verification
//
// GitHub never returns a repository secret's or organization variable's value,
// so exact equality is asserted inside a disposable repository: a
// workflow_dispatch workflow compares the provisioned value with the expected
// one and the run's conclusion becomes the authoritative assertion. Runs are
// correlated by a unique id surfaced as the run's display_title; the newest run
// is never assumed to belong to this test. The mechanism lives here so ADR-0003
// and ADR-0004 hold identically for every value kind.
// =============================================================================

const GITHUB_WRITE_RETRY_ATTEMPTS = 5;
const GITHUB_WRITE_RETRY_DELAY_MS = 5000;
const DEFAULT_VALUE_READ_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_POLL_INTERVAL_MS = 10000;

export type OrgOctokit = Awaited<ReturnType<typeof github.getOctokitForOrg>>;

type WorkflowRunListItem = {
  id: number;
  display_title?: string | null;
};

type WorkflowRunCompletion = Pick<
  WorkflowCompletionResult,
  'conclusion' | 'runId' | 'htmlUrl'
>;

export interface PrepareWorkflowVerificationOptions {
  org: string;
  repoName: string;
  /** File name under fixtures/workflows, e.g. 'verify-secret.yaml'. */
  workflowFixtureFileName: string;
  /**
   * Budget for workflow discovery, and the per-run budget shared by
   * correlation and completion. Default: 5 min.
   */
  timeoutMs?: number;
  /** Poll interval for workflow discovery, correlation and completion. */
  pollIntervalMs?: number;
}

/**
 * Handle returned by {@link prepareWorkflowVerification}: the workflow fixture
 * is committed and registered, so every later verification only dispatches a
 * fresh correlated run against it.
 */
export interface WorkflowVerification {
  org: string;
  repoName: string;
  workflowFixtureFileName: string;
  workflowId: number;
  /** GitHub client used to poll the dispatched run and read its completion. */
  octokit: OrgOctokit;
  /** Per-run budget shared by correlation and completion. */
  timeoutMs: number;
  pollIntervalMs: number;
}

export interface VerifyValueViaWorkflowOptions {
  /** workflow_dispatch inputs, without the correlation input. */
  inputValues: Record<string, string>;
  /** Value kind reported in failure diagnostics, e.g. 'Repository secret'. */
  failureLabel: string;
  /** Verified value name reported in failure diagnostics. */
  valueName: string;
  /** Input name the fixture reads to set the run's display_title. */
  correlationInputName?: string;
}

export interface WorkflowVerificationResult {
  correlationId: string;
  runId: number;
  htmlUrl: string;
}

function workflowRepoPath(workflowFixtureFileName: string): string {
  return `.github/workflows/${workflowFixtureFileName}`;
}

export function selectCorrelatedWorkflowRun<Run extends WorkflowRunListItem>(
  runs: Run[],
  correlationId: string,
): Run | null {
  return runs.find((run) => run.display_title === correlationId) ?? null;
}

function assertWorkflowRunSucceeded(
  completion: WorkflowRunCompletion,
  context: {
    failureLabel: string;
    valueName: string;
    repoName: string;
    correlationId: string;
  },
): void {
  if (completion.conclusion === 'success') {
    return;
  }

  throw new Error(
    `${context.failureLabel} value verification failed for ` +
      `${context.repoName}/${context.valueName} ` +
      `(correlation ${context.correlationId}): workflow run ` +
      `${completion.runId} concluded with ` +
      `'${completion.conclusion ?? 'none'}'. Run URL: ${completion.htmlUrl}`,
  );
}

async function retryTransientGitHubProbe<T>(
  probe: () => Promise<T>,
): Promise<T> {
  try {
    return await probe();
  } catch (error) {
    if (isRetryableGitHubError(error)) {
      throw createRetryableError(error);
    }

    throw error;
  }
}

function getDispatchStatusCode(error: unknown): number | undefined {
  const status = getStatusCode(error as { status?: number });
  if (status === 404) {
    return status;
  }

  const responseStatus = (
    error as { response?: { status?: unknown } } | null | undefined
  )?.response?.status;
  return responseStatus === 404 ? 404 : status;
}

async function dispatchWorkflowOnce(
  verification: WorkflowVerification,
  inputs: Record<string, string>,
): Promise<void> {
  try {
    await github.workflow.triggerWorkflow(
      verification.org,
      verification.repoName,
      verification.workflowId,
      'main',
      inputs,
      verification.octokit,
    );
  } catch (error) {
    // A 404 means GitHub listed the workflow before accepting dispatches, so
    // no run was created and retrying cannot double-dispatch. Transient
    // GitHub errors keep the same retry rules as other probes; every other
    // status (401, 403, 422, ...) propagates immediately.
    if (getDispatchStatusCode(error) === 404 || isRetryableGitHubError(error)) {
      throw createRetryableError(error);
    }

    throw error;
  }
}

async function writeVerifyWorkflow(
  options: PrepareWorkflowVerificationOptions,
  repoPath: string,
): Promise<void> {
  const fixturePath = path.join(
    resolveE2eFixturesPath(),
    'workflows',
    options.workflowFixtureFileName,
  );
  const workflowContent = await fs.readFile(fixturePath, 'utf-8');

  await retryAsync(
    () =>
      github.repo.setContent(
        repoPath,
        workflowContent,
        options.repoName,
        options.org,
        'main',
        `test: add ${options.workflowFixtureFileName} verification workflow`,
      ),
    {
      attempts: GITHUB_WRITE_RETRY_ATTEMPTS,
      shouldRetry: (error) => isRetryableGitHubError(error),
      getDelayMs: () => GITHUB_WRITE_RETRY_DELAY_MS,
    },
  );
}

async function waitForRegisteredWorkflowId(
  options: PrepareWorkflowVerificationOptions,
  repoPath: string,
  octokit: OrgOctokit,
  timeoutMs: number,
  pollIntervalMs: number,
): Promise<number> {
  const workflow = await pollUntil(
    () =>
      retryTransientGitHubProbe(async () => {
        const response = await octokit.rest.actions.listRepoWorkflows({
          owner: options.org,
          repo: options.repoName,
          per_page: 100,
        });
        const workflows = response.data.workflows as {
          id: number;
          path: string;
        }[];
        return (
          workflows.find((candidate) => candidate.path === repoPath) ?? null
        );
      }),
    {
      timeoutMs,
      intervalMs: pollIntervalMs,
      isDone: (value) => value !== null,
      shouldRetryError: isRetryableError,
      createTimeoutError: () =>
        new Error(
          `Timed out waiting for ${repoPath} to be discoverable in ${options.org}/${options.repoName}`,
        ),
    },
  );

  if (workflow === null) {
    throw new Error(
      `Expected ${repoPath} to be discoverable in ${options.org}/${options.repoName}`,
    );
  }

  return workflow.id;
}

async function waitForCorrelatedWorkflowRun(
  verification: WorkflowVerification,
  correlationId: string,
  timeoutMs: number,
): Promise<WorkflowRunListItem> {
  const run = await pollUntil(
    () =>
      retryTransientGitHubProbe(async () => {
        const response =
          await verification.octokit.rest.actions.listWorkflowRuns({
            owner: verification.org,
            repo: verification.repoName,
            workflow_id: verification.workflowId,
            per_page: 100,
          });
        return selectCorrelatedWorkflowRun(
          response.data.workflow_runs as WorkflowRunListItem[],
          correlationId,
        );
      }),
    {
      timeoutMs,
      intervalMs: verification.pollIntervalMs,
      isDone: (value) => value !== null,
      shouldRetryError: isRetryableError,
      createTimeoutError: () =>
        new Error(
          `Timed out waiting for a ${verification.workflowFixtureFileName} run ` +
            `with display_title '${correlationId}' in ${verification.org}/${verification.repoName}`,
        ),
    },
  );

  if (run === null) {
    throw new Error(
      `Expected a ${verification.workflowFixtureFileName} run with ` +
        `display_title '${correlationId}' in ${verification.org}/${verification.repoName}`,
    );
  }

  return run;
}

/**
 * Commits the verification workflow fixture and waits until GitHub registers
 * it, once per repository (ADR-0003). Every later
 * {@link verifyValueViaWorkflow} call reuses the returned handle.
 */
export async function prepareWorkflowVerification(
  options: PrepareWorkflowVerificationOptions,
): Promise<WorkflowVerification> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_VALUE_READ_TIMEOUT_MS;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const repoPath = workflowRepoPath(options.workflowFixtureFileName);
  const octokit = await github.getOctokitForOrg(options.org);

  await writeVerifyWorkflow(options, repoPath);
  const workflowId = await waitForRegisteredWorkflowId(
    options,
    repoPath,
    octokit,
    timeoutMs,
    pollIntervalMs,
  );

  return {
    org: options.org,
    repoName: options.repoName,
    workflowFixtureFileName: options.workflowFixtureFileName,
    workflowId,
    octokit,
    timeoutMs,
    pollIntervalMs,
  };
}

/**
 * Dispatches the prepared workflow exactly once with a fresh correlation id,
 * waits for the correlated run and asserts its conclusion. Correlation and
 * completion share the per-run budget.
 */
export async function verifyValueViaWorkflow(
  verification: WorkflowVerification,
  options: VerifyValueViaWorkflowOptions,
): Promise<WorkflowVerificationResult> {
  const correlationId = randomUUID();
  const startedAt = Date.now();
  const deadlineMs = startedAt + verification.timeoutMs;
  const workflowPath = workflowRepoPath(verification.workflowFixtureFileName);

  // Dispatched exactly once: a 404 means no run was created, so it is retried
  // within the same deadline; every successful dispatch is final and failed or
  // timed-out runs surface as test failures rather than being redispatched.
  // Keep the last underlying failure so a timeout can diagnose its real cause.
  let lastDispatchError: unknown;
  await pollUntil(
    async () => {
      try {
        await dispatchWorkflowOnce(verification, {
          ...options.inputValues,
          [options.correlationInputName ?? 'correlation_id']: correlationId,
        });
      } catch (error) {
        lastDispatchError = (error as { cause?: unknown })?.cause ?? error;
        throw error;
      }
    },
    {
      timeoutMs: Math.max(deadlineMs - Date.now(), 1),
      intervalMs: verification.pollIntervalMs,
      isDone: () => true,
      shouldRetryError: isRetryableError,
      createTimeoutError: () => {
        const timeoutMessage =
          `Timed out after ${Date.now() - startedAt}ms waiting for GitHub to ` +
          `accept a workflow_dispatch for workflow ${verification.workflowId} ` +
          `(${workflowPath}) in ${verification.org}/${verification.repoName}`;
        const status = getDispatchStatusCode(lastDispatchError);

        if (status === 404) {
          return new Error(
            `${timeoutMessage}: either the workflow is still not dispatchable ` +
              "or the GitHub App token lacks 'actions: write' on the org",
          );
        }

        const detail =
          lastDispatchError instanceof Error
            ? lastDispatchError.message
            : String(lastDispatchError);
        return new Error(
          `${timeoutMessage}: last dispatch failed` +
            (status === undefined ? '' : ` with HTTP ${status}`) +
            `: ${detail}`,
        );
      },
    },
  );

  const run = await waitForCorrelatedWorkflowRun(
    verification,
    correlationId,
    Math.max(deadlineMs - Date.now(), 1),
  );
  const completion = await github.workflow.waitForWorkflowCompletion(
    verification.org,
    verification.repoName,
    run.id,
    Math.max(deadlineMs - Date.now(), 1),
    verification.pollIntervalMs,
    verification.octokit,
  );

  assertWorkflowRunSucceeded(completion, {
    failureLabel: options.failureLabel,
    valueName: options.valueName,
    repoName: verification.repoName,
    correlationId,
  });

  return {
    correlationId,
    runId: completion.runId,
    htmlUrl: completion.htmlUrl,
  };
}

// Internal seams unit-tested directly (mirrors the k8s/diagnostics.ts pattern).
export { assertWorkflowRunSucceeded, retryTransientGitHubProbe };
