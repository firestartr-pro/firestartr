import {
  CleanupRunner,
  cleanupRenderedArtifacts,
  initE2e,
  type E2EApi,
} from '../..';
import {
  DEFAULT_E2E_ORG,
  LOCAL_RENDER_APPLY_TEST_TIMEOUT_MS,
  WAIT_FOR_CR_TIMEOUT_SECONDS,
} from '../../src/test-constants';
import { isRetryableGitHubError } from '../../src/gh/wait';
import {
  createRetryableError,
  isRetryableError,
  pollUntil,
} from '../../src/utils/async-control';

import type {
  GhOrgSettings,
  JsonPatchOperation,
  JsonValue,
} from '../../src/types';

const ORG_SETTINGS_FIXTURE = 'orgsettings-a';
const ORG_SETTINGS_READ_BACK_INTERVAL_MS = 5000;

// Settings the fixture sets that this test does not assert on. Destroying the
// CR does not revert them on GitHub, so the claim is patched to the values the
// org already has: applying it changes none of them, and nothing is left
// behind. Same field list and null handling as the importer's
// OrgSettingsGithubDecanter. billing_email and web_commit_signoff_required
// are handled separately below.
const PRESERVED_ORG_SETTINGS = [
  'twitter_username',
  'blog',
  'email',
  'location',
  'has_repository_projects',
  'default_repository_permission',
  'members_can_create_repositories',
  'members_can_create_public_repositories',
  'members_can_create_private_repositories',
  'members_can_create_internal_repositories',
  'members_can_create_pages',
  'members_can_create_public_pages',
  'members_can_create_private_pages',
  'members_can_fork_private_repositories',
  'advanced_security_enabled_for_new_repositories',
  'dependabot_alerts_enabled_for_new_repositories',
  'dependabot_security_updates_enabled_for_new_repositories',
  'dependency_graph_enabled_for_new_repositories',
  'secret_scanning_enabled_for_new_repositories',
  'secret_scanning_push_protection_enabled_for_new_repositories',
] as const;

type OrgSettingsSnapshot = Partial<
  Record<(typeof PRESERVED_ORG_SETTINGS)[number], unknown>
>;

function snapshotOrgSettings(
  raw: Record<string, unknown>,
): OrgSettingsSnapshot {
  const snapshot: OrgSettingsSnapshot = {};

  for (const key of PRESERVED_ORG_SETTINGS) {
    const value = raw[key];
    if (value !== undefined && value !== null) {
      snapshot[key] = value;
    }
  }

  return snapshot;
}

// Pin each preserved field to its current value. A field GitHub did not
// return (null, e.g. no twitter_username, or internal repos on a non-enterprise
// org) is removed from the claim, so Terraform does not manage it at all.
function buildPreserveSnapshotPatches(
  snapshot: OrgSettingsSnapshot,
): JsonPatchOperation[] {
  return PRESERVED_ORG_SETTINGS.map((key) =>
    key in snapshot
      ? {
          op: 'replace' as const,
          path: `/providers/github/${key}`,
          value: snapshot[key] as JsonValue,
        }
      : { op: 'remove' as const, path: `/providers/github/${key}` },
  );
}

function snapshotDrift(
  snapshot: Record<string, unknown>,
  raw: Record<string, unknown>,
): Record<string, { expected: unknown; actual: unknown }> {
  const drift: Record<string, { expected: unknown; actual: unknown }> = {};

  for (const [key, expected] of Object.entries(snapshot)) {
    if (raw[key] !== expected) {
      drift[key] = { expected, actual: raw[key] ?? null };
    }
  }

  return drift;
}

function orgSettingsMatch(
  settings: GhOrgSettings,
  expectedDescription: string,
): boolean {
  return (
    settings.description === expectedDescription &&
    settings.company === 'Prefapp' &&
    settings.hasOrganizationProjects === true &&
    settings.webCommitSignoffRequired === false
  );
}

async function withRetryableGitHubErrors<T>(
  read: () => Promise<T>,
): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (isRetryableGitHubError(error)) {
      throw createRetryableError(error);
    }

    throw error;
  }
}

function getOrgSettingsWithRetryableErrors(
  client: E2EApi,
): Promise<GhOrgSettings> {
  return withRetryableGitHubErrors(() => client.gh.getOrgSettings());
}

function getRawOrgSettingsWithRetryableErrors(
  client: E2EApi,
): Promise<Record<string, unknown>> {
  return withRetryableGitHubErrors(() => client.gh.getRawOrgSettings());
}

// GitHub org settings are a per-org singleton (one FirestartrGithubOrganization-
// Settings per org). This suite runs against the `firestartr-e2e` org.
// Destroying the singleton does NOT revert the values on GitHub: the last
// applied settings stay on the org and affect every later e2e run. So the
// claim only changes the asserted cosmetic fields (description, company,
// has_organization_projects); every other setting is pinned to a snapshot of
// the org taken before the apply, and sign-off is forced off. Patching instead
// of restoring in afterAll means a crash mid-test cannot leave anything behind.
// Create, then delete, must be one serialized lifecycle: both fight over the
// same github_organization_settings resource.
describe('Claim Render Local Org Settings E2E', () => {
  let client: E2EApi;
  let crPath = '';

  beforeAll(async () => {
    client = await initE2e(undefined, undefined, {
      namePrefix: 'org-settings-render-apply',
      onlyFiles: [ORG_SETTINGS_FIXTURE],
    });

    if (client.getOrg() !== DEFAULT_E2E_ORG) {
      throw new Error(
        `Org settings e2e must run only against disposable org '${DEFAULT_E2E_ORG}', got '${client.getOrg()}'.`,
      );
    }
  }, LOCAL_RENDER_APPLY_TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (!client) {
      return;
    }

    const cleanup = new CleanupRunner();

    // The test deletes the CR on success; this only fires if it threw earlier.
    if (crPath) {
      await cleanup.run('delete org settings CR', async () => {
        await client.k8s.deleteCr(crPath, WAIT_FOR_CR_TIMEOUT_SECONDS);
      });
    }

    await cleanup.run('cleanup rendered artifacts', async () => {
      await cleanupRenderedArtifacts(client);
    });

    cleanup.warnOnErrors('org-settings-render-apply', 'afterAll');
  }, LOCAL_RENDER_APPLY_TEST_TIMEOUT_MS);

  it(
    'should render, create, and delete org settings',
    async () => {
      // Run-unique sentinel so the assertion proves reconciliation wrote this
      // value, not a coincidental pre-existing one.
      const description = `E2E org settings ${client.getPrefix()} ${Date.now()}-${Math.random().toString(36).slice(2)}`;

      // Since 2026-12-04 GitHub rejects (422) a billing_email that is not a
      // verified billing contact, so the fixture placeholder cannot be sent.
      // Re-sending the address the org already has is accepted.
      // The same read is the snapshot of every preserved setting.
      const rawBefore = await pollUntil(
        () => getRawOrgSettingsWithRetryableErrors(client),
        {
          timeoutMs: WAIT_FOR_CR_TIMEOUT_SECONDS * 1000,
          intervalMs: ORG_SETTINGS_READ_BACK_INTERVAL_MS,
          isDone: () => true,
          shouldRetryError: isRetryableError,
        },
      );
      const billingEmail =
        typeof rawBefore.billing_email === 'string'
          ? rawBefore.billing_email
          : null;
      const snapshot = snapshotOrgSettings(rawBefore);
      if (!billingEmail) {
        throw new Error(
          'Cannot read the org billing_email; the claim needs the address the org already has (see issue #364)',
        );
      }
      // What destroy must leave untouched. billing_email is checked too: the
      // provider's destroy writes billing_email = "email@example.com", which
      // is only harmless while the org already holds that value (GitHub
      // rejects any other unverified address with 422, failing the destroy).
      const expectedAfterDestroy: Record<string, unknown> = {
        ...snapshot,
        billing_email: billingEmail,
      };

      // org and provider name are auto-patched from the claim taxonomy; the
      // billing email, the sentinel description, the sign-off override and the
      // snapshot of the preserved settings need explicit patches.
      const rendered = await client.claims.renderLocally(ORG_SETTINGS_FIXTURE, {
        patches: [
          ...buildPreserveSnapshotPatches(snapshot),
          {
            op: 'replace',
            path: '/providers/github/billing_email',
            value: billingEmail,
          },
          {
            op: 'replace',
            path: '/providers/github/description',
            value: description,
          },
          {
            // The shared renderer fixture enables org-wide commit sign-off.
            // Destroying the settings leaves it enforced on GitHub, and then
            // every repository apply fails with 422 "Commit signoff is
            // enforced by the organization and cannot be disabled", because
            // github_repository always sends web_commit_signoff_required=false.
            // Forced off rather than snapshotted, so a run also repairs an org
            // left with sign-off on.
            op: 'replace',
            path: '/providers/github/web_commit_signoff_required',
            value: false,
          },
        ],
      });

      const primaryCrPath = rendered.crPaths[0];
      if (!primaryCrPath) {
        throw new Error('No rendered CR path found for orgsettings-a claim');
      }
      crPath = primaryCrPath;

      // Clean slate in case a previous run crashed after apply. deleteCr is
      // already idempotent for missing resources, so other failures should fail.
      await client.k8s.deleteCr(crPath, WAIT_FOR_CR_TIMEOUT_SECONDS);

      // Create: apply and wait for the operator to reconcile the singleton.
      await client.k8s.applyCr(crPath);
      const result = await client.k8s.waitForCr(
        crPath,
        WAIT_FOR_CR_TIMEOUT_SECONDS,
      );
      expect(result).toBeDefined();

      // Confirm reconciliation actually pushed the settings to GitHub.
      const settings = await pollUntil(
        () => getOrgSettingsWithRetryableErrors(client),
        {
          timeoutMs: WAIT_FOR_CR_TIMEOUT_SECONDS * 1000,
          intervalMs: ORG_SETTINGS_READ_BACK_INTERVAL_MS,
          isDone: (currentSettings) =>
            orgSettingsMatch(currentSettings, description),
          shouldRetryError: isRetryableError,
          createTimeoutError: (lastSettings) =>
            new Error(
              `Timed out waiting for org settings to match expected values. Last observed: ${JSON.stringify(lastSettings ?? null)}`,
            ),
        },
      );
      expect(settings.description).toBe(description);
      expect(settings.company).toBe('Prefapp');
      expect(settings.hasOrganizationProjects).toBe(true);
      expect(settings.webCommitSignoffRequired).toBe(false);

      // Delete: deleteCr waits for the finalizer / terraform destroy to finish.
      // Org settings can never be "gone" from GitHub, so instead check what
      // destroy leaves on the org: sign-off still off, and billing_email and
      // every preserved setting still at their snapshot values.
      await client.k8s.deleteCr(crPath, WAIT_FOR_CR_TIMEOUT_SECONDS);
      crPath = '';

      const rawAfter = await pollUntil(
        () => getRawOrgSettingsWithRetryableErrors(client),
        {
          timeoutMs: WAIT_FOR_CR_TIMEOUT_SECONDS * 1000,
          intervalMs: ORG_SETTINGS_READ_BACK_INTERVAL_MS,
          isDone: (current) =>
            current.web_commit_signoff_required === false &&
            Object.keys(snapshotDrift(expectedAfterDestroy, current)).length ===
              0,
          shouldRetryError: isRetryableError,
          createTimeoutError: (last) =>
            new Error(
              `Org settings left changed after destroy. Sign-off: ${JSON.stringify(last?.web_commit_signoff_required ?? null)}, drift from snapshot: ${JSON.stringify(last ? snapshotDrift(expectedAfterDestroy, last) : null)}`,
            ),
        },
      );
      expect(rawAfter.web_commit_signoff_required).toBe(false);
      expect(snapshotDrift(expectedAfterDestroy, rawAfter)).toEqual({});
    },
    LOCAL_RENDER_APPLY_TEST_TIMEOUT_MS,
  );
});
