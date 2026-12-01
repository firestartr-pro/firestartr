import { posix } from 'path';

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
import { assertClaimIdentity, parseClaimYaml, requireOrg } from './support.js';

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
  /** Destination in the claims repo; required to create a path-required kind. */
  path?: string;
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

/** An explicit `--path` may only name the path an existing claim already has. */
function assertPathMatches(existingPath: string, path?: string): void {
  if (path !== undefined && posix.normalize(path) !== existingPath) {
    throw new Error(
      `--path ${path} does not match the existing claim path ${existingPath}`,
    );
  }
}

async function resolveTarget(
  repo: ClaimsRepo,
  kind: ClaimKind,
  name: string,
  path?: string,
): Promise<ApplyTarget> {
  const existing = await findExistingClaim(repo, kind, name);
  if (!existing) {
    return { operation: 'create', path: deterministicPath(kind, name, path) };
  }
  assertPathMatches(existing.filePath, path);
  return {
    operation: 'edit',
    path: existing.filePath,
    existingSha: existing.sha,
  };
}

/** The claim the claims map knows under `<Kind>-<name>`, with its path and sha. */
async function findExistingClaim(
  repo: ClaimsRepo,
  kind: ClaimKind,
  name: string,
): Promise<ResolvedClaim | undefined> {
  const map = await loadClaimsMap(repo);
  if (!claimExists(map, kind, name)) return undefined;
  const existing = await resolveClaim(repo, map, `${kind}-${name}`);
  // A stale map can point the name at a file that now holds another claim;
  // publishing there would overwrite that claim under its own sha.
  assertClaimIdentity(parseClaimYaml(existing.content), kind, name);
  return existing;
}

/**
 * The dry run's create/update line, best effort: without an org or a readable
 * claims repo the claim is printed alone. An explicit `--path` is checked
 * rather than swallowed, because it is the user's own input.
 */
async function describeDryRun(options: {
  org?: string;
  kind: ClaimKind;
  name: string;
  path?: string;
  writeDiagnostic: (output: string) => void;
}): Promise<void> {
  let orgName: string;
  try {
    orgName = requireOrg(options.org);
  } catch {
    return;
  }

  let existing: ResolvedClaim | undefined;
  try {
    const ref = resolveClaimsRepository(orgName);
    existing = await findExistingClaim(
      claimsRepo(createGitHubApi(), ref.owner, ref.repo),
      options.kind,
      options.name,
    );
  } catch (error) {
    options.writeDiagnostic(
      `Could not read the claims repo: ${
        error instanceof Error ? error.message : String(error)
      }\n`,
    );
    return;
  }

  if (existing) {
    assertPathMatches(existing.filePath, options.path);
    options.writeDiagnostic(
      `Would update ${options.kind}-${options.name} at ${existing.filePath}\n`,
    );
    return;
  }

  const destination =
    options.path !== undefined
      ? deterministicPath(options.kind, options.name, options.path)
      : defaultDestination(options.kind, options.name);
  options.writeDiagnostic(
    destination
      ? `Would create ${options.kind}-${options.name} at ${destination}\n`
      : `Would create ${options.kind}-${options.name}\n`,
  );
}

/** The kind's default destination; undefined when it only takes `--path`. */
function defaultDestination(kind: ClaimKind, name: string): string | undefined {
  try {
    return deterministicPath(kind, name);
  } catch {
    return undefined;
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
      path,
      writeOutput,
      writeDiagnostic,
    } = options;
    const output = serializeClaim(claim);

    if (!commit) {
      writeOutput(output);
      await describeDryRun({ org, kind, name, path, writeDiagnostic });
      return { output };
    }

    const orgName = requireOrg(org);
    const ref = resolveClaimsRepository(orgName);
    const repo = claimsRepo(createGitHubApi(), ref.owner, ref.repo);
    const target = await resolveTarget(repo, kind, name, path);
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
