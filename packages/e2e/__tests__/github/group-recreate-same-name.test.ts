/**
 * Group recreated with the same name e2e.
 *
 * Goal: a CR deleted and created again under the same name while the operator
 * is busy must not inherit the deletion of the old CR (work items are matched
 * by metadata.uid, not only by name). Regression test for issue #330.
 *
 * Runs in the regular parallel batch (`group-recreate-same-name` in the
 * `github` suite), so other suites keep the operator queue busy.
 *
 * Setup: destroys stale group-a fixture CRs and its GitHub team.
 *
 * Test (3 cycles, same rendered manifest every time):
 * 1. Render group-a once with an explicit name and no members.
 * 2. Apply its FirestartrGithubGroup CR; wait for PROVISIONED.
 * 3. Delete the CR by its claimRef annotation with forceFinalizers (no
 *    wait for the operator) and delete the GitHub team the old CR owned.
 * 4. Apply the same manifest again straight away, so the new CR has the name
 *    and a different uid while the old deletion can still be queued.
 * 5. Wait for PROVISIONED on the new CR; expect the GitHub team to exist.
 * 6. Repeat from 3 until 3 cycles are done.
 * 7. After the last cycle, wait for PROVISIONED once more and expect the
 *    GitHub team to exist.
 *
 * Teardown: deletes the rendered CR and its GitHub team, then rendered
 * artifacts.
 */

import {
  cleanupRenderedArtifacts,
  createNameBuilder,
  destroyFixtureResources,
  initE2e,
  type E2EApi,
} from '../..';
import { buildGroupClaimPatches } from '../../src/claim-patches';
import {
  CLAIM_KIND_TO_CR_KIND,
  FIRESTARTR_API_VERSION,
  getFirestartrAnnotation,
} from '../../src/claim-taxonomy';
import { destroyOrgResources } from '../../src/cleanup/org-resources';
import { pickRenderedCr } from '../../src/render-artifacts';
import {
  LOCAL_RENDER_APPLY_TEST_TIMEOUT_MS,
  WAIT_FOR_CR_TIMEOUT_SECONDS,
} from '../../src/test-constants';

const CYCLES = 3;
const CLAIM_REF_ANNOTATION = getFirestartrAnnotation('claimRef');

describe('Group recreated with the same name E2E', () => {
  let client: E2EApi;
  let groupName: string;

  async function forceDeleteGroup(): Promise<void> {
    await client.k8s.deleteCustomResourcesByAnnotation({
      kind: CLAIM_KIND_TO_CR_KIND['GroupClaim'],
      apiVersion: FIRESTARTR_API_VERSION,
      annotationKey: CLAIM_REF_ANNOTATION,
      annotationValues: [`GroupClaim/${groupName}`],
      timeout: WAIT_FOR_CR_TIMEOUT_SECONDS,
      forceFinalizers: true,
    });
    await destroyOrgResources(client, [groupName]);
  }

  beforeAll(async () => {
    client = await initE2e(undefined, undefined, {
      namePrefix: 'group-recreate-same-name',
    });
    groupName = createNameBuilder(client.getPrefix()).build('group-a');

    await destroyFixtureResources(client, client.getPrefix(), ['group-a'], {
      strict: true,
      logPrefix: 'group-recreate-same-name',
    });
  }, LOCAL_RENDER_APPLY_TEST_TIMEOUT_MS);

  afterAll(async () => {
    await forceDeleteGroup();
    await cleanupRenderedArtifacts(client);
  }, LOCAL_RENDER_APPLY_TEST_TIMEOUT_MS);

  it(
    'provisions the new CR every time a group is deleted and created again with the same name',
    async () => {
      const rendered = await client.claims.renderLocally('group-a', {
        patches: buildGroupClaimPatches({ name: groupName, members: [] }),
      });
      const crPath = await pickRenderedCr(
        rendered.crPaths,
        'FirestartrGithubGroup',
      );

      await client.k8s.applyCr(crPath);
      await client.k8s.waitForCr(crPath, WAIT_FOR_CR_TIMEOUT_SECONDS);

      for (let cycle = 1; cycle <= CYCLES; cycle++) {
        console.log(`[group-recreate-same-name] cycle ${cycle}/${CYCLES}`);

        await forceDeleteGroup();
        await client.k8s.applyCr(crPath);
        await client.k8s.waitForCr(crPath, WAIT_FOR_CR_TIMEOUT_SECONDS);

        expect(await client.gh.groupExists(groupName)).toBe(true);
      }
    },
    LOCAL_RENDER_APPLY_TEST_TIMEOUT_MS * CYCLES,
  );
});
