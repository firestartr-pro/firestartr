/**
 * Claim Render Local Component Repository Secrets from a SecretsClaim template
 * e2e.
 *
 * Goal: a ComponentClaim can reference a key declared in
 * `externalSecrets.templates[]` of a SecretsClaim exactly like a pulled key,
 * and the value reaches the GitHub repository Actions secret. ExternalSecrets
 * is not run: a plain Secret holds the composed value ESO would produce.
 *
 * Setup: destroys stale fixture CRs, except the default group, which
 * ensureDefaultGroup reuses or recreates.
 *
 * Test:
 * 1. Create and apply a plain Secret with the composed value under key
 *    `composed`.
 * 2. Patch the render-context SecretsClaim: pulled key `user`, and
 *    `templates[]` with `composed` = `${{ ref:secretsclaim:<claim>:user }}-x`.
 * 3. Render component-a with a secret that refs `<claim>:composed`; the
 *    render must succeed (the templated key is referenceable).
 * 4. Disable admin enforcement on the repository (workflow goes to main).
 * 5. Apply the rendered CRs and wait for them.
 * 6. Expect the repository secret to exist.
 * 7. Commit the verification workflow and dispatch it: the secret must hold
 *    the composed value.
 * 8. Render again with a ref to an unknown key `<claim>:missing`; the render
 *    must fail.
 *
 * Teardown: dispose the plain Secret, destroy fixture resources (deletes the
 * repository), clean rendered artifacts.
 */
import {
  CleanupRunner,
  applyAndWaitCrPaths,
  cleanupRenderedArtifacts,
  createNameBuilder,
  createTempOpaqueSecret,
  destroyFixtureResources,
  ensureDefaultGroup,
  initE2e,
  type E2EApi,
  type FixtureResourceInput,
  type TempOpaqueSecret,
} from '../..';
import { buildComponentClaimPatches } from '../../src/claim-patches';
import { isNotFound, type GithubError } from '../../src/gh/errors';
import {
  prepareWorkflowVerification,
  verifyValueViaWorkflow,
} from '../../src/gh/workflow-verification';
import { isRetryableGitHubError } from '../../src/gh/wait';
import { disableRepositoryAdminEnforcementInManifest } from '../../src/repository-admin-enforcement';
import { pickRenderedCr } from '../../src/render-artifacts';
import { LOCAL_RENDER_APPLY_TEST_TIMEOUT_MS } from '../../src/test-constants';
import {
  createRetryableError,
  isRetryableError,
  pollUntil,
} from '../../src/utils/async-control';

const REPO_SECRET_NAME = 'E2E_TEMPLATED_SECRET';
const PULLED_KEY = 'user';
const TEMPLATED_KEY = 'composed';
const COMPOSED_VALUE = 'templated-user-x';
const VERIFY_SECRET_WORKFLOW_FILE_NAME = 'verify-secret.yaml';
const REPO_SECRET_TIMEOUT_MS = 5 * 60 * 1000;
const WORKFLOW_RUN_TIMEOUT_MS = 5 * 60 * 1000;
const TEST_TIMEOUT_MS =
  LOCAL_RENDER_APPLY_TEST_TIMEOUT_MS + WORKFLOW_RUN_TIMEOUT_MS;

describe('Claim Render Local Component Repository Secrets Templates E2E', () => {
  let client: E2EApi;
  let tempSecret: TempOpaqueSecret | null = null;
  let fixtures: FixtureResourceInput[] = [];
  let componentName = '';

  beforeAll(async () => {
    client = await initE2e(undefined, undefined, {
      namePrefix: 'repo-secrets-tpl',
      onlyFiles: ['firestartr', 'component_a'],
    });

    const nameBuilder = createNameBuilder(client.getPrefix());
    componentName = nameBuilder.build('component-a');
    fixtures = [
      {
        fixtureName: 'firestartr',
        claimName: nameBuilder.build('default-group'),
      },
      { fixtureName: 'component-a', claimName: componentName },
    ];

    await destroyFixtureResources(client, client.getPrefix(), fixtures, {
      logPrefix: 'repo-secrets-tpl',
      strict: true,
      keepDefaultGroup: true,
    });
  }, LOCAL_RENDER_APPLY_TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (!client) {
      return;
    }

    const cleanup = new CleanupRunner();

    if (tempSecret) {
      await cleanup.run('dispose plain secret', async () => {
        await tempSecret?.dispose();
      });
    }

    await cleanup.run('destroy fixture resources', async () => {
      await destroyFixtureResources(client, client.getPrefix(), fixtures, {
        logPrefix: 'repo-secrets-tpl-afterall',
        strict: true,
      });
    });

    await cleanup.run('cleanup rendered artifacts', async () => {
      await cleanupRenderedArtifacts(client);
    });

    cleanup.warnOnErrors('repo-secrets-tpl', 'afterAll');
  }, LOCAL_RENDER_APPLY_TEST_TIMEOUT_MS);

  it(
    'provisions a repository secret from a templated SecretsClaim key and rejects an unknown key',
    async () => {
      const defaultGroup = await ensureDefaultGroup(client);
      const nameBuilder = createNameBuilder(client.getPrefix());

      tempSecret = await createTempOpaqueSecret(client, {
        name: nameBuilder.build('repo-secret'),
        key: TEMPLATED_KEY,
        value: COMPOSED_VALUE,
      });
      await tempSecret.apply();

      await client.claims.patchContextFile('secret-a', [
        { op: 'replace', path: '/name', value: tempSecret.name },
        { op: 'remove', path: '/system' },
        { op: 'replace', path: '/owner', value: defaultGroup.ref },
        {
          op: 'replace',
          path: '/providers/external_secrets/externalSecrets/secrets',
          value: [{ secretName: PULLED_KEY, remoteRef: PULLED_KEY }],
        },
        {
          op: 'add',
          path: '/providers/external_secrets/externalSecrets/templates',
          value: [
            {
              secretName: TEMPLATED_KEY,
              value: `\${{ ref:secretsclaim:${tempSecret.name}:${PULLED_KEY} }}-x`,
            },
          ],
        },
      ]);

      const rendered = await client.claims.renderLocally('component-a', {
        patches: buildComponentClaimPatches({
          name: componentName,
          ownerRef: defaultGroup.ref,
          secrets: [
            {
              name: REPO_SECRET_NAME,
              value: tempSecret.claimSecretRefForKey(TEMPLATED_KEY),
            },
          ],
        }),
      });
      const repositoryCrPath = await pickRenderedCr(
        rendered.crPaths,
        'FirestartrGithubRepository',
      );

      await disableRepositoryAdminEnforcementInManifest(repositoryCrPath);
      await applyAndWaitCrPaths(client, rendered.crPaths);

      await pollUntil(
        async () => {
          try {
            return await client.gh.getRepoSecret(
              componentName,
              REPO_SECRET_NAME,
            );
          } catch (error) {
            if (isNotFound(error as GithubError)) {
              return null;
            }
            if (isRetryableGitHubError(error)) {
              throw createRetryableError(error);
            }
            throw error;
          }
        },
        {
          timeoutMs: REPO_SECRET_TIMEOUT_MS,
          intervalMs: 5000,
          isDone: (value) => value !== null,
          shouldRetryError: isRetryableError,
          createTimeoutError: () =>
            new Error(`Timed out waiting for ${REPO_SECRET_NAME} to exist`),
        },
      );

      const verification = await prepareWorkflowVerification({
        org: client.getOrg(),
        repoName: componentName,
        workflowFixtureFileName: VERIFY_SECRET_WORKFLOW_FILE_NAME,
      });
      await verifyValueViaWorkflow(verification, {
        failureLabel: 'Templated repository secret',
        valueName: REPO_SECRET_NAME,
        inputValues: {
          secret_name: REPO_SECRET_NAME,
          expected_value: COMPOSED_VALUE,
        },
      });

      await expect(
        client.claims.renderLocally('component-a', {
          patches: buildComponentClaimPatches({
            name: componentName,
            ownerRef: defaultGroup.ref,
            secrets: [
              {
                name: REPO_SECRET_NAME,
                value: `ref:secretsclaim:${tempSecret.name}:missing`,
              },
            ],
          }),
        }),
      ).rejects.toThrow();
    },
    TEST_TIMEOUT_MS,
  );
});
