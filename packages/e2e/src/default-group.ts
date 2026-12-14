import common from 'catalog_common';
import {
  CLAIM_KIND_TO_CR_KIND,
  FIRESTARTR_API_VERSION,
  getFirestartrAnnotation,
} from './claim-taxonomy';
import { buildGroupClaimPatches } from './claim-patches';
import { GRACEFUL_DELETE_TIMEOUT_SECONDS } from './cleanup/constants';
import { destroyOrgResources } from './cleanup/org-resources';
import { hasDesiredStatus } from './k8s/wait';
import { createNameBuilder } from './names';
import { pickRenderedCr } from './render-artifacts';
import { WAIT_FOR_CR_TIMEOUT_SECONDS } from './test-constants';
import type { E2EApi } from './types';
import type { K8sResource } from './k8s/types';

const DEFAULT_GROUP_SUFFIX = 'default-group';
const CLAIM_REF_ANNOTATION = getFirestartrAnnotation('claimRef');

export type DefaultGroup = {
  name: string;
  ref: `group:${string}`;
  tfStateKey: string;
};

/**
 * A default group left behind by a previous test can be reused as-is when it
 * is healthy. Recreating it would mean deleting the CR and applying the same
 * name again; if the operator still had the deletion queued, that work item
 * would be replayed against the new CR. Reuse keeps the object identity.
 */
async function findReusableDefaultGroup(
  client: E2EApi,
  name: string,
): Promise<DefaultGroup | null> {
  let items: K8sResource[];

  try {
    items = await client.k8s.listCustomResourcesByAnnotation({
      kind: CLAIM_KIND_TO_CR_KIND['GroupClaim'],
      apiVersion: FIRESTARTR_API_VERSION,
      annotationKey: CLAIM_REF_ANNOTATION,
      annotationValues: [`GroupClaim/${name}`],
    });
  } catch (err) {
    common.logger.warn(
      `[e2e-default-group] could not list existing CRs for '${name}', recreating it: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );

    return null;
  }

  const item = (items ?? []).find(
    (candidate) =>
      !(candidate?.metadata as { deletionTimestamp?: unknown })
        ?.deletionTimestamp,
  );

  if (!item) return null;

  if (!hasDesiredStatus(item, 'PROVISIONED')) {
    common.logger.info(
      `[e2e-default-group] existing CR for '${name}' is not PROVISIONED, recreating it`,
    );

    return null;
  }

  const tfStateKey = (item.spec as { firestartr?: { tfStateKey?: string } })
    ?.firestartr?.tfStateKey;

  if (typeof tfStateKey !== 'string' || tfStateKey.length === 0) {
    common.logger.info(
      `[e2e-default-group] existing CR for '${name}' has no tfStateKey, recreating it`,
    );

    return null;
  }

  // The CR can claim PROVISIONED while the remote team was removed by a
  // previous teardown; applying a fresh CR is the only way to repair that.
  if (!(await client.gh.groupExists(name))) {
    common.logger.info(
      `[e2e-default-group] existing CR for '${name}' has no GitHub team, recreating it`,
    );

    return null;
  }

  common.logger.info(
    `[e2e-default-group] reusing healthy default group '${name}' (tfStateKey ${tfStateKey})`,
  );

  return {
    name,
    ref: `group:${name}`,
    tfStateKey,
  };
}

/**
 * Deletes a stale default group letting the operator run the deletion: the
 * operator removes the finalizer as part of that work item, so once the CR is
 * gone no deletion work is left pending for that name. Force-removing the
 * finalizer would leave the queued deletion behind, and it would then run
 * against whatever CR takes the name. If the operator cannot finish the
 * deletion, this throws instead of recreating the group.
 */
async function cleanupExistingDefaultGroup(
  client: E2EApi,
  name: string,
): Promise<void> {
  const deleteOptions = {
    kind: CLAIM_KIND_TO_CR_KIND['GroupClaim'],
    apiVersion: FIRESTARTR_API_VERSION,
    annotationKey: CLAIM_REF_ANNOTATION,
    annotationValues: [`GroupClaim/${name}`],
  };

  try {
    await client.k8s.deleteCustomResourcesByAnnotation({
      ...deleteOptions,
      timeout: GRACEFUL_DELETE_TIMEOUT_SECONDS,
      forceFinalizers: false,
    });
  } catch (err) {
    // Forcing the finalizers would leave the queued deletion behind and it
    // would run against the CR recreated under the same name (#330).
    throw new Error(
      `Graceful deletion of default group '${name}' did not finish; aborting recreation: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
  }

  await destroyOrgResources(client, [name]);
}

async function pinDefaultGroupContext(
  client: E2EApi,
  name: string,
  tfStateKey: string,
): Promise<void> {
  await client.claims.restartContext();

  await client.claims.patchContextFile('firestartr', [
    ...buildGroupClaimPatches({ name, members: [] }),
    {
      op: 'add',
      path: '/providers/github/tfStateKey',
      value: tfStateKey,
    },
  ]);
}

export function getDefaultGroupName(prefix: string): string {
  return createNameBuilder(prefix).build(DEFAULT_GROUP_SUFFIX);
}

export async function ensureDefaultGroup(
  client: E2EApi,
): Promise<DefaultGroup> {
  const name = getDefaultGroupName(client.getPrefix());

  const reusable = await findReusableDefaultGroup(client, name);

  if (reusable) {
    await pinDefaultGroupContext(client, name, reusable.tfStateKey);

    return reusable;
  }

  await cleanupExistingDefaultGroup(client, name);

  const renderedGroup = await client.claims.renderLocally('firestartr', {
    patches: buildGroupClaimPatches({ name, members: [] }),
  });

  const primaryCrPath = await pickRenderedCr(
    renderedGroup.crPaths,
    'FirestartrGithubGroup',
  );

  await client.k8s.applyCr(primaryCrPath);
  await client.k8s.waitForCr(primaryCrPath, WAIT_FOR_CR_TIMEOUT_SECONDS);

  const tfStateKey = await client.k8s.getGroupTfStateKey(name);
  if (!tfStateKey) {
    throw new Error(`Could not resolve tfStateKey for default group '${name}'`);
  }

  await pinDefaultGroupContext(client, name, tfStateKey);

  return {
    name,
    ref: `group:${name}`,
    tfStateKey,
  };
}
