import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { pointInTimeCheck, watchCheckRuns } from '../src/claims/checkRuns';
import { createOctokitApi } from '../src/github/octokitApi';
import { watchWetPrChecks } from '../src/claims/wetPrChecks';
import { MemoryGitHubApi } from './fixtures/memoryGitHubApi';

import type { Octokit } from '@octokit/rest';

const REF = { owner: 'example', repo: 'state-infra' };
const HEAD_CHECK = {
  name: 'plan',
  conclusion: 'success',
  status: 'completed',
  output: { title: null, summary: 'Plan passed', text: null },
  html_url: 'https://github.com/example/state-infra/checks/1',
};
const FAILED_APPLY = {
  ...HEAD_CHECK,
  name: 'apply',
  conclusion: 'failure',
  output: { title: null, summary: 'Apply failed', text: null },
  html_url: 'https://github.com/example/state-infra/checks/2',
};

type ApiCheck = Omit<typeof HEAD_CHECK, 'conclusion'> & { conclusion: string | null };

function checkApi(
  checksForRef: (ref: string, page: number) => ApiCheck[],
  mergeSha: string | null = 'merge-sha',
) {
  const octokit = {
    rest: {
      pulls: {
        get: jest.fn(async () => ({
          data: { head: { sha: 'head-sha' }, merge_commit_sha: mergeSha },
        })),
      },
      checks: {
        listForRef: jest.fn(async ({ ref, page = 1 }: { ref: string; page?: number }) => ({
          data: { check_runs: checksForRef(ref, page) },
        })),
      },
    },
  } as unknown as Octokit;
  return createOctokitApi(octokit);
}

const wetCrYaml = (name: string) =>
  [
    'kind: FirestartrTerraformWorkspace',
    'metadata:',
    `  name: ${name}`,
    '  annotations:',
    '    firestartr.dev/claim-ref: ComponentClaim/example',
    '    firestartr.dev/last-state-pr: state-infra#7',
  ].join('\n');

/**
 * A wet PR (`state-infra#7`) found through the last-state-pr annotation of
 * `crCount` archived CRs that all point at it.
 */
async function wetPrWatch(options: {
  crCount?: number;
  merged?: boolean;
  headChecks?: ApiCheck[];
  mergeChecks?: ApiCheck[];
}) {
  const { crCount = 1, merged = false, headChecks = [HEAD_CHECK], mergeChecks = headChecks } = options;
  const archive = new MemoryGitHubApi();
  for (let index = 0; index < crCount; index++) {
    archive.setFile(REF, `cr-${index}.yaml`, wetCrYaml(`workspace-${index}`));
  }
  const tarball = await archive.downloadTarball(REF, 'main');
  const pullsGet = jest.fn(async () => ({
    data: {
      number: 7,
      html_url: 'https://github.com/example/state-infra/pull/7',
      state: merged ? 'closed' : 'open',
      merged,
      head: { sha: 'head-sha' },
      merge_commit_sha: 'merge-sha',
    },
  }));
  const octokit = {
    rest: {
      repos: {
        get: jest.fn(async () => ({ data: { default_branch: 'main' } })),
        downloadTarballArchive: jest.fn(async () => ({ data: tarball })),
      },
      pulls: { list: jest.fn(async () => ({ data: [] })), get: pullsGet },
      checks: {
        listForRef: jest.fn(async ({ ref }: { ref: string }) => ({
          data: { check_runs: ref === 'merge-sha' ? mergeChecks : headChecks },
        })),
      },
    },
  } as unknown as Octokit;
  const diagnostic = jest.fn();
  const watch = () =>
    watchWetPrChecks(
      createOctokitApi(octokit),
      { owner: 'example', repo: 'claims' },
      { claimType: 'ComponentClaim', claimName: 'example', stateRepos: ['example/state-infra'] },
      diagnostic,
    );
  return { watch, diagnostic, pullsGet, octokit };
}

describe('wet PR checks on head and merge commits', () => {
  it('fetches PR details only once when five archived CRs share a wait target', async () => {
    const { watch, diagnostic, pullsGet, octokit } = await wetPrWatch({ crCount: 5 });

    await watch();

    expect(pullsGet).toHaveBeenCalledTimes(1);
    expect(pullsGet).toHaveBeenCalledWith({ ...REF, pull_number: 7 });
    expect(octokit.rest.repos.downloadTarballArchive).toHaveBeenCalledTimes(1);
    expect(diagnostic.mock.calls).toEqual([
      ['Watching wet PR example/state-infra#7...\n'],
      ['All checks passed ✓\n'],
    ]);
  });

  it('reads a shared head and merge SHA only once', async () => {
    const checksForRef = jest.fn(() => [HEAD_CHECK]);
    const api = checkApi(checksForRef, 'head-sha');

    const result = await watchCheckRuns(api, REF, 7);

    expect(result.overallConclusion).toBe('success');
    expect(result.checkRuns).toHaveLength(1);
    expect(checksForRef).toHaveBeenCalledTimes(1);
    expect(checksForRef).toHaveBeenCalledWith('head-sha', 1);
  });

  it('preserves no_checks for a point-in-time read when neither SHA has checks', async () => {
    const api = checkApi(() => []);

    const result = await pointInTimeCheck(api, REF, 7);

    expect(result.overallConclusion).toBe('no_checks');
    expect(result.checkRuns).toEqual([]);
  });

  it('fails when head checks pass but checks on the distinct merge SHA fail', async () => {
    const api = checkApi((ref) => ref === 'merge-sha' ? [FAILED_APPLY] : [HEAD_CHECK]);

    const result = await watchCheckRuns(api, REF, 7);

    expect(result.overallConclusion).toBe('failure');
    expect(result.checkRuns.map((check) => check.name)).toEqual(['plan', 'apply']);
  });

  it('succeeds when reconciliation checks exist only on the merge commit', async () => {
    const api = checkApi((ref) => ref === 'merge-sha' ? [HEAD_CHECK] : []);
    jest.useFakeTimers();
    try {
      const watching = watchCheckRuns(api, REF, 7, { timeoutMs: 200, pollIntervalMs: 50 });
      await jest.advanceTimersByTimeAsync(200);

      const result = await watching;

      expect(result.overallConclusion).toBe('success');
      expect(result.checkRuns).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('includes failed checks after the first result page', async () => {
    const api = checkApi((_ref, page) => page === 1 ? Array(100).fill(HEAD_CHECK) : [FAILED_APPLY], null);

    const result = await watchCheckRuns(api, REF, 7);

    expect(result.overallConclusion).toBe('failure');
    expect(result.checkRuns).toHaveLength(101);
  });

  it('times out rather than passing when merge-commit checks never register', async () => {
    const api = checkApi((ref) => ref === 'head-sha' ? [HEAD_CHECK] : []);
    jest.useFakeTimers();
    try {
      const watching = watchCheckRuns(api, REF, 7, { timeoutMs: 200, pollIntervalMs: 50 });
      await jest.advanceTimersByTimeAsync(200);

      expect((await watching).overallConclusion).toBe('timeout');
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps polling while merge-commit reconciliation checks have not registered', async () => {
    let mergePolls = 0;
    const api = checkApi((ref) => {
      if (ref === 'head-sha') return [HEAD_CHECK];
      mergePolls++;
      if (mergePolls === 1) return [];
      if (mergePolls === 2) return [{ ...FAILED_APPLY, status: 'in_progress', conclusion: null }];
      return [FAILED_APPLY];
    });
    jest.useFakeTimers();
    try {
      const watching = watchCheckRuns(api, REF, 7, { timeoutMs: 1000, pollIntervalMs: 100 });
      await jest.advanceTimersByTimeAsync(200);

      const result = await watching;

      expect(result.overallConclusion).toBe('failure');
      expect(result.checkRuns.map((check) => check.name)).toEqual(['plan', 'apply']);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('wet PR watch after the provision workflow merged the wet PR', () => {
  const SYNTH_RUNNING = { ...HEAD_CHECK, name: 'synth', conclusion: null, status: 'in_progress' };
  const APPLY_OK = { ...HEAD_CHECK, name: 'apply' };
  const APPLY_RUNNING = { ...APPLY_OK, conclusion: null, status: 'in_progress' };
  const NEUTRAL = { ...HEAD_CHECK, name: 'lint', conclusion: 'neutral' };

  /** Runs the watch under fake timers and reports whether it settled yet. */
  async function startWatching(options: Parameters<typeof wetPrWatch>[0]) {
    const { watch, diagnostic } = await wetPrWatch(options);
    let outcome: 'pending' | 'passed' | string = 'pending';
    const watching = watch().then(
      () => { outcome = 'passed'; },
      (error: Error) => { outcome = error.message; },
    );
    return { diagnostic, watching, outcome: () => outcome };
  }

  it('passes once the apply succeeded, without waiting for a slow synth run', async () => {
    const { watch, diagnostic } = await wetPrWatch({ merged: true, mergeChecks: [APPLY_OK, SYNTH_RUNNING] });

    await expect(watch()).resolves.toBeUndefined();

    expect(diagnostic).toHaveBeenCalledWith(
      'Waiting on example/state-infra#7 (merged): 2/3 check runs done, pending: synth\n',
    );
    expect(diagnostic).toHaveBeenLastCalledWith('All checks passed ✓\n');
  });

  it('fails as soon as one apply of several failed, while another still runs', async () => {
    const { watch } = await wetPrWatch({
      merged: true,
      mergeChecks: [{ ...APPLY_OK, name: 'a - apply' }, { ...FAILED_APPLY, name: 'b - apply' }, { ...APPLY_RUNNING, name: 'c - apply' }],
    });

    await expect(watch()).rejects.toThrow('Wet PR checks failed: failure');
  });

  it('settles when every apply of a wet PR with several resources completed', async () => {
    const { watch } = await wetPrWatch({
      merged: true,
      mergeChecks: [{ ...APPLY_OK, name: 'a - apply' }, { ...APPLY_OK, name: 'b - apply' }, SYNTH_RUNNING],
    });

    await expect(watch()).resolves.toBeUndefined();
  });

  it('settles when the apply concluded skipped', async () => {
    const { watch } = await wetPrWatch({
      merged: true,
      mergeChecks: [{ ...APPLY_OK, conclusion: 'skipped' }, SYNTH_RUNNING],
    });

    await expect(watch()).resolves.toBeUndefined();
  });

  it('still fails when a completed check failed on the merged PR', async () => {
    const { watch } = await wetPrWatch({ merged: true, mergeChecks: [FAILED_APPLY, SYNTH_RUNNING] });

    await expect(watch()).rejects.toThrow('Wet PR checks failed: failure');
  });

  describe('with fake timers', () => {
    beforeEach(() => { jest.useFakeTimers(); });
    afterEach(() => { jest.useRealTimers(); });

    it('does not pass before the apply ran, even if a neutral run completed', async () => {
      const run = await startWatching({ merged: true, mergeChecks: [APPLY_RUNNING, NEUTRAL] });

      await jest.advanceTimersByTimeAsync(60_000);

      expect(run.outcome()).toBe('pending');
      expect(run.diagnostic).not.toHaveBeenCalledWith('All checks passed ✓\n');
      await jest.advanceTimersByTimeAsync(30 * 60 * 1000);
      await run.watching;
    });

    it('times out when a merged PR never confirms its apply', async () => {
      const run = await startWatching({ merged: true, mergeChecks: [SYNTH_RUNNING] });

      await jest.advanceTimersByTimeAsync(31 * 60 * 1000);
      await run.watching;

      expect(run.outcome()).toBe('Wet PR checks failed: timeout');
      expect(run.diagnostic).toHaveBeenCalledWith(
        'example/state-infra#7 is merged but its apply is not confirmed: 1 check run(s) did not finish in time (synth)\n',
      );
    });

    it('waits for every apply of a wet PR with several resources', async () => {
      const run = await startWatching({
        merged: true,
        mergeChecks: [{ ...APPLY_OK, name: 'a - apply' }, { ...APPLY_RUNNING, name: 'b - apply' }, SYNTH_RUNNING],
      });

      await jest.advanceTimersByTimeAsync(60_000);

      expect(run.outcome()).toBe('pending');
      await jest.advanceTimersByTimeAsync(31 * 60 * 1000);
      await run.watching;
      expect(run.outcome()).toBe('Wet PR checks failed: timeout');
    });

    it('keeps waiting while the PR is open, even if the apply succeeded', async () => {
      const run = await startWatching({ merged: false, mergeChecks: [APPLY_OK, SYNTH_RUNNING] });

      await jest.advanceTimersByTimeAsync(31 * 60 * 1000);
      await run.watching;

      expect(run.outcome()).toBe('Wet PR checks failed: timeout');
    });

    it('does not pass an open PR whose check failed while another still runs', async () => {
      const run = await startWatching({ merged: false, mergeChecks: [FAILED_APPLY, SYNTH_RUNNING] });

      await jest.advanceTimersByTimeAsync(31 * 60 * 1000);
      await run.watching;

      expect(run.outcome()).toBe('Wet PR checks failed: timeout');
    });

    it('prints a progress line on every poll while it waits', async () => {
      const run = await startWatching({ merged: false, mergeChecks: [SYNTH_RUNNING] });

      await jest.advanceTimersByTimeAsync(35_000);

      const progress = run.diagnostic.mock.calls.filter(([line]) => String(line).startsWith('Waiting on'));
      expect(progress.length).toBeGreaterThanOrEqual(3);
      await jest.advanceTimersByTimeAsync(31 * 60 * 1000);
      await run.watching;
    });
  });
});
