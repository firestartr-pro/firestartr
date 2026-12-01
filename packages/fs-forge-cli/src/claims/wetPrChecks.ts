import { isSettledAfterMerge, watchCheckRuns } from './checkRuns.js';
import { findCrOnMainBranch } from './stateRepo.js';
import { findWetPr } from './wetPr.js';

import type { LastStatePrRedirect } from './wetPr.js';

import type { CheckRunSummary, GitHubApi, RepoRef } from '../github/api.js';

export interface WetPrCheckWatch {
  claimType: string;
  claimName: string;
  stateRepos: string[];
}

function progressLine(
  label: string,
  merged: boolean,
  checkRuns: CheckRunSummary[],
  timedOut: boolean,
): string {
  const pending = checkRuns.filter((cr) => cr.status !== 'completed');
  const names = pending.map((cr) => cr.name).join(', ');
  if (timedOut && merged) {
    return (
      `${label} is merged but ${pending.length} check run(s) did not finish ` +
      `in time (${names}); judging it by the ${checkRuns.length - pending.length} ` +
      'that completed\n'
    );
  }
  return (
    `Waiting on ${label} (${merged ? 'merged' : 'open'}): ` +
    `${checkRuns.length - pending.length}/${checkRuns.length} check runs done` +
    `${names ? `, pending: ${names}` : ''}\n`
  );
}

/**
 * Post-provision step shared by the claim mutations and the Feature mutations:
 * locate the wet (state repo) PR for the claim and watch its check runs until
 * completion. Throws when the checks do not all pass.
 */
export async function watchWetPrChecks(
  api: GitHubApi,
  ref: RepoRef,
  watch: WetPrCheckWatch,
  diagnostic: (line: string) => void,
): Promise<void> {
  const targets = new Map<string, LastStatePrRedirect>();
  for (const repo of watch.stateRepos) {
    const wetPr = await findWetPr(
      api,
      [repo],
      watch.claimType,
      watch.claimName,
    );
    if (wetPr) {
      const target = wetPr.lastStatePrRedirect ?? wetPr;
      targets.set(`${target.repo}#${target.number}`, target);
    } else {
      const crs = await findCrOnMainBranch(
        api,
        repo,
        watch.claimType,
        watch.claimName,
      );
      for (const cr of crs) {
        if (!cr.lastStatePr) continue;
        const { repo, number } = cr.lastStatePr;
        targets.set(`${repo}#${number}`, cr.lastStatePr);
      }
    }
  }

  if (targets.size === 0) {
    diagnostic('No wet PR found for this claim; skipping check watch.\n');
    return;
  }

  for (const target of targets.values()) {
    diagnostic(`Watching wet PR ${target.repo}#${target.number}...\n`);
    const watchRepoName = target.repo.split('/')[1];
    const targetRef = { owner: target.owner, repo: watchRepoName };
    const label = `${target.repo}#${target.number}`;
    // The provision workflow stops once it merges the wet PR; the operator
    // reconciles afterwards. A merged PR whose completed runs already give a
    // verdict (or that ran out of time) is judged by those runs alone.
    let merged = false;
    const result = await watchCheckRuns(api, targetRef, target.number, {
      waitForRegistration: true,
      onPoll: async (checkRuns, timedOut) => {
        if (!merged) {
          merged = (await api.getPullRequest(targetRef, target.number)).merged;
        }
        diagnostic(progressLine(label, merged, checkRuns, timedOut));
      },
      settleWhen: (checkRuns, timedOut) =>
        merged && (timedOut || isSettledAfterMerge(checkRuns)),
    });
    if (result.overallConclusion !== 'success') {
      throw new Error(`Wet PR checks failed: ${result.overallConclusion}`);
    }
  }
  diagnostic('All checks passed ✓\n');
}
