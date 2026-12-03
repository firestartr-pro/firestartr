import { claimsRepo } from '../claims/claimsRepo.js';
import { applyDefaultsFromRepo } from '../claims/defaults.js';
import { deterministicPath } from '../claims/deterministicPath.js';
import { serializeClaim } from '../claims/keyOrdering.js';
import { createGitHubApi } from '../github/index.js';
import {
  parseStateRepos,
  resolveClaimsRepository,
} from '../context/resolve.js';
import { annotateClaimFields, claimFields } from '../utils/claimOrigins.js';
import {
  formatUnifiedDiff,
  formatUnifiedDiffText,
} from '../utils/mutateClaim.js';
import { withAuditTrail } from './auditIssue.js';
import { publishClaimAndWait } from './publish.js';
import { requireOrg, validatePresentation } from './support.js';

import type { AuditTrailOptions } from './auditIssue.js';
import type { ClaimKind } from './definitions.js';
import type { ClaimPresentationOptions } from './support.js';
import type { ClaimField, ClaimOriginFlags } from '../utils/claimOrigins.js';

export interface ClaimCreationOptions extends AuditTrailOptions {
  org?: string;
  kind: ClaimKind;
  name: string;
  claim: Record<string, unknown>;
  commit?: boolean;
  waitForChecks?: boolean;
  stateRepos?: string[];
  path?: string;
  /** `--diff`, `--show-defaults` and `--json`. */
  presentation?: ClaimPresentationOptions;
  /** Which flag paths the user passed and which came from schema defaults. */
  origins?: ClaimOriginFlags;
  writeOutput: (output: string) => void;
  writeDiagnostic: (output: string) => void;
}

export interface ClaimCreationResult {
  output: string;
  publishUrl?: string;
}

function formatCreationDiff(
  claim: Record<string, unknown>,
  merged: Record<string, unknown> | undefined,
  fields: ClaimField[],
  json: boolean,
): string {
  if (json) return JSON.stringify({ fields }, undefined, 2);
  if (!merged) return formatUnifiedDiff({}, claim);
  return formatUnifiedDiffText(
    serializeClaim({}),
    annotateClaimFields(merged, fields),
  );
}

export async function runClaimCreation(
  options: ClaimCreationOptions,
): Promise<ClaimCreationResult> {
  try {
    const {
      org,
      kind,
      name,
      claim,
      commit = false,
      waitForChecks = false,
      stateRepos,
      path,
      presentation = {},
      origins = { flagPaths: [], defaultPaths: [] },
      writeOutput,
      writeDiagnostic,
    } = options;
    validatePresentation(presentation);
    const showDefaults = presentation.showDefaults === true;
    const json = presentation.json === true;
    const destinationPath = commit
      ? deterministicPath(kind, name, path)
      : undefined;
    const orgName = commit || showDefaults ? requireOrg(org) : undefined;
    const target = orgName ? resolveClaimsRepository(orgName) : undefined;
    const repo = target
      ? claimsRepo(createGitHubApi(), target.owner, target.repo)
      : undefined;
    const output = serializeClaim(claim);

    if (presentation.diff === true || showDefaults) {
      const merged =
        showDefaults && repo
          ? await applyDefaultsFromRepo(repo, claim, 'tolerant')
          : undefined;
      const fields = claimFields({ claim, merged, ...origins });
      writeDiagnostic(`${formatCreationDiff(claim, merged, fields, json)}\n`);
    }
    if (!repo || !destinationPath || !orgName) {
      writeOutput(output);
      return { output };
    }

    const { publishUrl } = await withAuditTrail(
      { repo, operation: 'create', kind, name },
      options,
      (audit) =>
        publishClaimAndWait(
          {
            repo,
            kind,
            name,
            output,
            path: destinationPath,
            noWait: false,
            waitForChecks,
            stateRepos: stateRepos ?? parseStateRepos(undefined, orgName),
            audit,
            rejectExistingClaim: true,
          },
          { output: writeOutput, diagnostic: writeDiagnostic },
        ),
    );
    return { output, publishUrl };
  } catch (error) {
    if (error instanceof Error) throw error;
    throw new Error(`Claim creation failed: ${String(error)}`);
  }
}
