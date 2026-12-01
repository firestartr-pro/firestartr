import { claimExists } from '../claims/claimsMap.js';
import {
  claimsRepo,
  loadClaimsMap,
  resolveClaim,
} from '../claims/claimsRepo.js';
import { deterministicPath } from '../claims/deterministicPath.js';
import { serializeClaim } from '../claims/keyOrdering.js';
import {
  parseStateRepos,
  resolveClaimsRepository,
} from '../context/resolve.js';
import { createGitHubApi } from '../github/index.js';
import { withAuditTrail } from './auditIssue.js';
import { publishClaimAndWait } from './publish.js';
import { requireOrg } from './support.js';

import type { ResolvedClaim } from '../claims/claimsMap.js';
import type { ClaimsRepo } from '../claims/claimsRepo.js';
import type { AuditTrailOptions } from './auditIssue.js';
import type { ClaimKind } from './definitions.js';

export interface ClaimApplyOptions extends AuditTrailOptions {
  org?: string;
  kind: ClaimKind;
  name: string;
  claim: Record<string, unknown>;
  commit?: boolean;
  noWait?: boolean;
  waitForChecks?: boolean;
  stateRepos?: string[];
  writeOutput: (output: string) => void;
  writeDiagnostic: (output: string) => void;
}

export interface ClaimApplyResult {
  output: string;
  publishUrl?: string;
}

/** Where `apply` publishes: a new claim, or the one the claims map knows. */
type ApplyTarget =
  | { operation: 'create'; path: string }
  | { operation: 'edit'; path: string; existingSha: string };

async function resolveTarget(
  repo: ClaimsRepo,
  kind: ClaimKind,
  name: string,
): Promise<ApplyTarget> {
  const existing = await findExistingClaim(repo, kind, name);
  return existing
    ? { operation: 'edit', path: existing.filePath, existingSha: existing.sha }
    : { operation: 'create', path: deterministicPath(kind, name) };
}

/** The claim the claims map knows under `<Kind>-<name>`, with its path and sha. */
async function findExistingClaim(
  repo: ClaimsRepo,
  kind: ClaimKind,
  name: string,
): Promise<ResolvedClaim | undefined> {
  const map = await loadClaimsMap(repo);
  if (!claimExists(map, kind, name)) return undefined;
  return resolveClaim(repo, map, `${kind}-${name}`);
}

/**
 * The dry run's create/update line. It skips the destination path for a kind
 * that only takes an explicit one, which `apply` does not carry.
 */
async function describeTarget(
  repo: ClaimsRepo,
  kind: ClaimKind,
  name: string,
  writeDiagnostic: (output: string) => void,
): Promise<void> {
  const existing = await findExistingClaim(repo, kind, name);
  if (existing) {
    writeDiagnostic(`Would update ${kind}-${name} at ${existing.filePath}\n`);
    return;
  }
  let path: string | undefined;
  try {
    path = deterministicPath(kind, name);
  } catch {
    // A kind that needs an explicit path: it would be created, path unknown.
  }
  writeDiagnostic(
    path
      ? `Would create ${kind}-${name} at ${path}\n`
      : `Would create ${kind}-${name}\n`,
  );
}

/**
 * The dry run reports create vs update only when the claims repo is readable:
 * without an org, or when the repo read fails, the claim is printed alone.
 */
async function describeDryRun(options: {
  org?: string;
  kind: ClaimKind;
  name: string;
  writeDiagnostic: (output: string) => void;
}): Promise<void> {
  let orgName: string;
  try {
    orgName = requireOrg(options.org);
  } catch {
    return;
  }
  try {
    const ref = resolveClaimsRepository(orgName);
    await describeTarget(
      claimsRepo(createGitHubApi(), ref.owner, ref.repo),
      options.kind,
      options.name,
      options.writeDiagnostic,
    );
  } catch (error) {
    options.writeDiagnostic(
      `Could not read the claims repo: ${
        error instanceof Error ? error.message : String(error)
      }\n`,
    );
  }
}

export async function runClaimApply(
  options: ClaimApplyOptions,
): Promise<ClaimApplyResult> {
  try {
    const {
      org,
      kind,
      name,
      claim,
      commit = false,
      noWait = false,
      waitForChecks = false,
      stateRepos,
      writeOutput,
      writeDiagnostic,
    } = options;
    const output = serializeClaim(claim);

    if (!commit) {
      writeOutput(output);
      await describeDryRun({ org, kind, name, writeDiagnostic });
      return { output };
    }

    const orgName = requireOrg(org);
    const ref = resolveClaimsRepository(orgName);
    const repo = claimsRepo(createGitHubApi(), ref.owner, ref.repo);
    const target = await resolveTarget(repo, kind, name);
    const { publishUrl } = await withAuditTrail(
      { repo, operation: target.operation, kind, name },
      options,
      (audit) =>
        publishClaimAndWait(
          {
            repo,
            kind,
            name,
            output,
            path: target.path,
            existingSha:
              target.operation === 'edit' ? target.existingSha : undefined,
            noWait,
            waitForChecks,
            stateRepos: stateRepos ?? parseStateRepos(undefined, orgName),
            audit,
            rejectExistingClaim: target.operation === 'create',
          },
          { output: writeOutput, diagnostic: writeDiagnostic },
        ),
    );
    return { output, publishUrl };
  } catch (error) {
    if (error instanceof Error) throw error;
    throw new Error(`Claim apply failed: ${String(error)}`);
  }
}
