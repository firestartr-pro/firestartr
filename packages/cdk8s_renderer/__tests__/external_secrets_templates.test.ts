import { validateClaimAgainstSchema } from '../src/skills/validate-claim-against-schema';

import {
  createTestContext,
  RendererTestContext,
  rendererTestFixtures,
} from './auxiliar';

const EXTERNAL_SECRETS_PATH = '/providers/external_secrets/externalSecrets';

function findExternalSecret(renderedMap: Record<string, any>): any {
  return Object.values(renderedMap).find(
    (cr: any) => cr.kind === 'ExternalSecret',
  );
}

const ref = (key: string) => `\${{ ref:secretsclaim:secret_a:${key} }}`;

describe('SecretsClaim externalSecrets.templates[]', () => {
  let context: RendererTestContext;

  beforeEach(async () => {
    context = await createTestContext({
      onlyFiles: ['secret_a', 'system_a', 'domain_a', 'user_a', 'group_a'],
    });
  });

  afterEach(async () => {
    await context.destroy();
  });

  async function patchExternalSecrets(
    secrets: string[],
    templates?: { secretName: string; value: string }[],
  ) {
    const value: any = {
      secrets: secrets.map((secretName) => ({ secretName })),
    };

    if (templates) value.templates = templates;

    await context.applyPatches('secret_a', [
      { op: 'replace', path: EXTERNAL_SECRETS_PATH, value },
    ]);
  }

  async function renderExternalSecret() {
    const { renderedMap } = await context.renderClaims(
      { claimRefs: ['SecretsClaim-secret_a'] },
      { crsPath: rendererTestFixtures.noCrs },
    );

    return findExternalSecret(renderedMap);
  }

  it('renders a template with several refs', async () => {
    await patchExternalSecrets(
      ['user', 'pass'],
      [
        {
          secretName: 'dsn',
          value: `postgres://${ref('user')}:${ref('pass')}@db.internal:5432/app`,
        },
      ],
    );

    const target = (await renderExternalSecret()).spec.target;

    expect(target.template.data).toEqual({
      dsn: 'postgres://{{ index . "user" }}:{{ index . "pass" }}@db.internal:5432/app',
    });
  });

  it('renders static text around one ref', async () => {
    await patchExternalSecrets(
      ['api_token'],
      [{ secretName: 'auth-header', value: `Bearer ${ref('api_token')}` }],
    );

    const target = (await renderExternalSecret()).spec.target;

    expect(target.template.data).toEqual({
      'auth-header': 'Bearer {{ index . "api_token" }}',
    });
  });

  it('renders several templates sharing ingredients', async () => {
    await patchExternalSecrets(
      ['mq_user', 'mq_pass'],
      [
        {
          secretName: 'amqp-url',
          value: `amqps://${ref('mq_user')}:${ref('mq_pass')}@mq.internal:5671`,
        },
        {
          secretName: 'mq-basic-auth',
          value: `${ref('mq_user')}:${ref('mq_pass')}`,
        },
      ],
    );

    const target = (await renderExternalSecret()).spec.target;

    expect(target.template.data).toEqual({
      'amqp-url':
        'amqps://{{ index . "mq_user" }}:{{ index . "mq_pass" }}@mq.internal:5671',
      'mq-basic-auth': '{{ index . "mq_user" }}:{{ index . "mq_pass" }}',
    });
  });

  it('keeps pulled keys next to templated keys', async () => {
    await patchExternalSecrets(
      ['user', 'pass'],
      [{ secretName: 'userpass', value: `${ref('user')}:${ref('pass')}` }],
    );

    const externalSecret = await renderExternalSecret();

    expect(externalSecret.spec.target.template.mergePolicy).toBe('Merge');
    expect(externalSecret.spec.data.map((d: any) => d.secretKey)).toEqual([
      'user',
      'pass',
    ]);
  });

  it('renders exactly as before when templates is absent', async () => {
    await patchExternalSecrets(['user']);

    const externalSecret = await renderExternalSecret();

    expect(externalSecret.spec.target).toEqual({
      name: 'secret-a',
      creationPolicy: 'Owner',
      deletionPolicy: 'Delete',
    });
  });

  it('validates templates[] against the claim schema', async () => {
    await patchExternalSecrets(
      ['user'],
      [{ secretName: 'bad key!', value: 'x' }],
    );

    const result = await validateClaimAgainstSchema({
      claimPath: await context.getFilePath('secret_a'),
      schemaType: 'SecretsClaim',
    });

    expect(result.valid).toBe(false);
  });
});
