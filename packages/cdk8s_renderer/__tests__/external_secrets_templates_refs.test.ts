import {
  createTestContext,
  RendererTestContext,
  rendererTestFixtures,
} from './auxiliar';

const EXTERNAL_SECRETS_PATH = '/providers/external_secrets/externalSecrets';

const REF = (key: string) => `ref:secretsclaim:secret_a:${key}`;

// Claims that consume a SecretsClaim key, and how to point each one at a key.
const CONSUMERS: {
  name: string;
  file: string;
  claimRef: string;
  checksKeys?: boolean;
  patch: (key: string) => any[];
}[] = [
  {
    name: 'ComponentClaim secrets',
    file: 'component_a',
    claimRef: 'ComponentClaim-component_a',
    patch: (key: string) => [
      {
        op: 'add',
        path: '/providers/github/secrets',
        value: { actions: [{ name: 'SECRET_1', value: REF(key) }] },
      },
    ],
  },
  {
    name: 'OrgSettingsClaim org_secrets',
    file: 'orgsettings_secrets_a',
    claimRef: 'OrgSettingsClaim-github_org_settings_secrets',
    patch: (key: string) => [
      {
        op: 'replace',
        path: '/providers/github/org_secrets/actions/0/value',
        value: REF(key),
      },
    ],
  },
  {
    name: 'OrgSettingsClaim actions_variables',
    file: 'orgsettings_vars_a',
    claimRef: 'OrgSettingsClaim-github_org_settings_vars',
    patch: (key: string) => [
      {
        op: 'replace',
        path: '/providers/github/actions_variables/0/value',
        value: REF(key),
      },
    ],
  },
  {
    name: 'TFWorkspaceClaim values',
    file: 'tfworkspace_a',
    claimRef: 'TFWorkspaceClaim-tfworkspace_a',
    patch: (key: string) => [
      {
        op: 'add',
        path: '/providers/terraform/values/secret_value',
        value: REF(key),
      },
    ],
  },
  {
    name: 'OrgWebhookClaim secretRef',
    // the webhook ref is resolved but its key is not cross-checked at render time
    checksKeys: false,
    file: 'orgwebhook_a',
    claimRef: 'OrgWebhookClaim-orgwebhook_a',
    patch: (key: string) => [
      {
        op: 'replace',
        path: '/providers/github/webhook/secretRef',
        value: REF(key),
      },
    ],
  },
];

describe('SecretsClaim templated keys referenced by other claims', () => {
  let context: RendererTestContext;

  beforeEach(async () => {
    context = await createTestContext({
      onlyFiles: [
        'secret_a',
        'system_a',
        'domain_a',
        'user_a',
        'group_a',
        'group_b',
        'group_c',
        'firestartr',
        'component_a',
        'orgsettings_secrets_a',
        'orgsettings_vars_a',
        'tfworkspace_a',
        'orgwebhook_a',
      ],
    });

    await context.applyPatches('secret_a', [
      {
        op: 'replace',
        path: EXTERNAL_SECRETS_PATH,
        value: {
          // rds_conn is pulled because other fixture entries reference it
          secrets: [{ secretName: 'user' }, { secretName: 'rds_conn' }],
          templates: [
            {
              secretName: 'dsn',
              value: '${{ ref:secretsclaim:secret_a:user }}',
            },
          ],
        },
      },
    ]);
  });

  afterEach(async () => {
    await context.destroy();
  });

  async function render(claimRef: string) {
    return context.renderClaims(
      { claimRefs: [claimRef, 'SecretsClaim-secret_a'] },
      { crsPath: rendererTestFixtures.noCrs },
    );
  }

  describe.each(CONSUMERS)('$name', ({ file, claimRef, patch, checksKeys }) => {
    it('renders when it references a templated key', async () => {
      await context.applyPatches(file, patch('dsn'));

      await expect(render(claimRef)).resolves.toBeDefined();
    });

    it('renders when it references a pulled key', async () => {
      await context.applyPatches(file, patch('user'));

      await expect(render(claimRef)).resolves.toBeDefined();
    });

    (checksKeys === false ? it.skip : it)(
      'still fails on a key that is neither pulled nor templated',
      async () => {
        await context.applyPatches(file, patch('nope'));

        await expect(render(claimRef)).rejects.toThrow();
      },
    );
  });
});
