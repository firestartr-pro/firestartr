import { Flags } from '@oclif/core';
import YAML from 'yaml';

import { orgFromContext, resolveContext } from '../context/resolve.js';
import { claimSchemasDir, loadClaimSchema } from '../schema/claimSchemas.js';
import { deriveVariantGroups } from '../utils/deriveFlags.js';

import type { AuditTrailOptions } from './auditIssue.js';
import type { ClaimKind } from './definitions.js';
import type { ClaimOriginFlags } from '../utils/claimOrigins.js';
import type { VariantGroup } from '../utils/deriveFlags.js';

export const ORG_FLAG = Flags.string({
  description:
    'GitHub organization containing the claims repo (default: FSCRT_ORG, then the config entry matching the current directory)',
  env: 'FSCRT_ORG',
  // The default reads this machine's config file, so caching it would bake a
  // developer's org into oclif.manifest.json and ship it to every user.
  noCacheDefault: true,
  default: async () => orgFromContext(),
});

export const MUTATION_CONTROL_FLAGS = {
  org: ORG_FLAG,
  unset: Flags.string({
    description: 'Remove a dotted field path',
    multiple: true,
  }),
  diff: Flags.boolean({
    description: 'Print the claim diff to stderr',
  }),
  'show-defaults': Flags.boolean({
    description: 'Show defaults-filled fields in the diff (implies --diff)',
  }),
  json: Flags.boolean({
    description: 'Print the diff as JSON (requires --diff or --show-defaults)',
  }),
  commit: Flags.boolean({
    description:
      'Commit the claim and run the unattended provision workflow: open a PR, wait for verification, merge it, dispatch hydration, wait for it to finish, and merge the resulting second PR.',
  }),
  'no-wait': Flags.boolean({
    description: 'Skip waiting for the provision workflow to complete',
  }),
  'wait-for-checks': Flags.boolean({
    description:
      'After provisioning, watch wet PR check runs until completion (requires --commit; --no-wait-for-checks to skip)',
    default: true,
    allowNo: true,
  }),
  'state-repos': Flags.string({
    description:
      'Comma-separated state repos for --wait-for-checks (default: <org>/state-github,<org>/state-infra)',
  }),
};

function buildAuditTrailFlags(dependsOnCommit: boolean) {
  const commitDep = dependsOnCommit ? { dependsOn: ['commit'] } : {};
  return {
    issue: Flags.integer({
      description:
        'Link the commit to an existing claims-repo issue (adds "Closes #N" to the claim PR)',
      ...commitDep,
      exclusive: ['create-issue'],
    }),
    'create-issue': Flags.boolean({
      description:
        'Open an issue in the claims repo before committing, then link it to the claim PR',
      ...commitDep,
      exclusive: ['issue'],
    }),
    'issue-title': Flags.string({
      description: 'Title for the issue opened by --create-issue',
      dependsOn: ['create-issue'],
    }),
    'issue-body': Flags.string({
      description: 'Body for the issue opened by --create-issue',
      dependsOn: ['create-issue'],
    }),
  };
}

/** The audit-trail flags every `--commit` command carries. */
export const AUDIT_TRAIL_FLAGS = buildAuditTrailFlags(true);

/** The audit-trail flags for commands that always commit without a `--commit` flag. */
export const STANDALONE_AUDIT_TRAIL_FLAGS = buildAuditTrailFlags(false);

/** Maps the parsed `--issue*` flags onto the audit-trail options. */
export function auditTrailOptions(flags: {
  issue?: number;
  'create-issue'?: boolean;
  'issue-title'?: string;
  'issue-body'?: string;
}): AuditTrailOptions {
  return {
    issue: flags.issue,
    createIssue: flags['create-issue'],
    issueTitle: flags['issue-title'],
    issueBody: flags['issue-body'],
  };
}

/** The `--diff`/`--show-defaults`/`--json` flags every mutation command carries. */
export interface ClaimPresentationOptions {
  diff?: boolean;
  showDefaults?: boolean;
  json?: boolean;
}

/** `--json` is a rendering of the diff, never a standalone output. */
export function validatePresentation(
  presentation: ClaimPresentationOptions,
): void {
  if (
    presentation.json === true &&
    presentation.diff !== true &&
    presentation.showDefaults !== true
  ) {
    throw new Error('--json requires --diff or --show-defaults');
  }
}

/** The part of oclif's `parse()` metadata that says where a flag value came from. */
interface ParsedFlagMetadata {
  flags?: Record<string, { setFromDefault?: boolean } | undefined>;
}

/**
 * Splits the parsed flags into the ones the user passed and the ones oclif
 * filled from a schema default, so a built claim can be attributed to its
 * origins. `flagClaimPaths` maps a flag whose claim path is not its flag name
 * (the generated `--feature`) to that path.
 */
export function claimOriginFlags(
  flags: Record<string, unknown>,
  metadata: ParsedFlagMetadata,
  flagClaimPaths: Record<string, string> = {},
): ClaimOriginFlags {
  const defaultFlagNames = Object.entries(metadata.flags ?? {})
    .filter(([, entry]) => entry?.setFromDefault === true)
    .map(([name]) => name);
  const fromDefault = new Set(defaultFlagNames);
  const claimPath = (flagName: string) => flagClaimPaths[flagName] ?? flagName;
  return {
    flagPaths: Object.keys(flags)
      .filter((name) => !fromDefault.has(name))
      .map(claimPath),
    defaultPaths: defaultFlagNames.map(claimPath),
  };
}

/**
 * The `--org` value, which oclif already fills from `FSCRT_ORG`, then from the
 * config entry matching the current directory.
 */
export function requireOrg(
  parsedOrg: string | undefined,
  message = '--org or FSCRT_ORG is required',
): string {
  if (parsedOrg) return parsedOrg;
  const resolution = resolveContext();
  const error = resolution.ok ? undefined : resolution.error;
  throw new Error(
    error ? `${message} (${error.code}: ${error.message})` : message,
  );
}

export function parseClaimYaml(content: string): Record<string, unknown> {
  const claim: unknown = YAML.parse(content);
  if (typeof claim !== 'object' || claim === null || Array.isArray(claim)) {
    throw new Error('The claim file does not contain a YAML object');
  }
  return claim as Record<string, unknown>;
}

export function assertClaimIdentity(
  claim: Record<string, unknown>,
  kind: ClaimKind,
  name: string,
): void {
  if (claim.kind !== kind || claim.name !== name) {
    throw new Error(`Resolved claim identity does not match ${kind}-${name}`);
  }
}

export async function loadVariantGroups(
  root: string,
  kind: ClaimKind,
): Promise<VariantGroup[]> {
  return deriveVariantGroups(loadClaimSchema(claimSchemasDir(root), kind));
}
