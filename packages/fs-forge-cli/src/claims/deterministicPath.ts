import { posix } from 'path';

import { CLAIM_PATH_CAPABILITIES, KIND_CAPABILITIES } from './kindRegistry.js';

import type { ClaimKindName } from './kinds.js';

export type ClaimPathCapability =
  | { readonly requiresExplicitPath: true }
  | { readonly directory: string; readonly requiresExplicitPath: false };

const PATH_ONLY_MESSAGE = `--path is only supported for ${KIND_CAPABILITIES.filter(
  ({ requiresPath }) => requiresPath,
)
  .map(({ kind }) => kind)
  .join(' and ')}`;

function pathCapability(kind: string): ClaimPathCapability | undefined {
  return CLAIM_PATH_CAPABILITIES[kind as ClaimKindName];
}

export function assertCreatePath(
  kind: string,
  commit: boolean | undefined,
  explicitPath: string | undefined,
): void {
  const capability = pathCapability(kind);
  if (explicitPath && capability?.requiresExplicitPath === false) {
    throw new Error(PATH_ONLY_MESSAGE);
  }
  if (commit === true && capability?.requiresExplicitPath && !explicitPath) {
    throw new Error(`--path is required when committing a ${kind}`);
  }
}

/**
 * Whether `explicitPath` is already normalized and lives under `claims/`.
 */
function isNormalizedClaimsPath(explicitPath: string): boolean {
  return (
    posix.normalize(explicitPath) === explicitPath &&
    explicitPath.startsWith('claims/')
  );
}

/**
 * An explicit `--path` must be a normalized claims/ path naming `<name>.yaml`.
 */
function assertClaimPathShape(name: string, explicitPath: string): void {
  if (
    !isNormalizedClaimsPath(explicitPath) ||
    posix.basename(explicitPath) !== `${name}.yaml`
  ) {
    throw new Error(
      `--path must be a normalized claims/ path ending in ${name}.yaml`,
    );
  }
}

/**
 * Rejects an explicit `--path` the kind cannot use, on its own and therefore
 * before any network call. A kind that requires `--path` must also get the file
 * name right; for the rest an explicit `--path` only names an existing claim's
 * path, which the claims map checks once it has been read.
 */
export function assertExplicitPath(
  kind: string,
  name: string,
  explicitPath: string,
): void {
  if (pathCapability(kind)?.requiresExplicitPath === true) {
    assertClaimPathShape(name, explicitPath);
    return;
  }
  if (!isNormalizedClaimsPath(explicitPath)) {
    throw new Error('--path must be a normalized claims/ path');
  }
}

export function deterministicPath(
  kind: string,
  name: string,
  explicitPath?: string,
): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) {
    throw new Error(`Invalid claim name: ${name}`);
  }

  const capability = pathCapability(kind);
  if (capability?.requiresExplicitPath === true) {
    if (!explicitPath) {
      throw new Error(`${kind} requires --path when committing`);
    }
    assertClaimPathShape(name, explicitPath);
    return explicitPath;
  }

  if (explicitPath) {
    throw new Error(PATH_ONLY_MESSAGE);
  }

  if (!capability) throw new Error(`Unsupported claim kind: ${kind}`);
  return `claims/${capability.directory}/${name}.yaml`;
}
