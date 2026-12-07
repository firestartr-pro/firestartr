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

  describe('escaping', () => {
    async function renderValue(value: string, secrets = ['token']) {
      await patchExternalSecrets(secrets, [{ secretName: 'out', value }]);

      return (await renderExternalSecret()).spec.target.template.data.out;
    }

    it('passes a single-brace ${VAR} through next to a ref', async () => {
      expect(
        await renderValue(`export CACHE=\${HOME}/cache TOKEN=${ref('token')}`),
      ).toBe('export CACHE=${HOME}/cache TOKEN={{ index . "token" }}');
    });

    it('produces a literal ${{ with $${{', async () => {
      expect(await renderValue('echo $${{ not a ref }}')).toBe(
        'echo ${{ "{{" }} not a ref }}',
      );
    });

    it('does not read an escaped ref as a ref', async () => {
      // `other` is not declared in secrets[], yet the render must not fail.
      expect(await renderValue('$${{ ref:secretsclaim:secret_a:other }}')).toBe(
        '${{ "{{" }} ref:secretsclaim:secret_a:other }}',
      );
    });

    it('does not load a claim for an escaped legacy secret ref', async () => {
      expect(await renderValue('$${{ secret:missing.token }}')).toBe(
        '${{ "{{" }} secret:missing.token }}',
      );
    });

    it('escapes a stray {{ in static text so it is never evaluated', async () => {
      expect(await renderValue(`{{ .Env }} ${ref('token')}`)).toBe(
        '{{ "{{" }} .Env }} {{ index . "token" }}',
      );
    });

    it('escapes a lone { right before a ref so it does not fuse into {{{', async () => {
      const out = await renderValue(`{${ref('token')}}`);

      expect(out).toBe('{{ "{" }}{{ index . "token" }}}');
      expect(out).not.toContain('{{{');
    });

    it('escapes an odd run of braces right before a ref', async () => {
      const out = await renderValue(`{{{${ref('token')}}}}`);

      expect(out).toBe('{{ "{{" }}{{ "{" }}{{ index . "token" }}}}}');
      expect(out).not.toContain('{{{');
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

  describe('fails the render on invalid templates', () => {
    it.each([
      {
        name: 'a ref to another claim',
        templates: [
          {
            secretName: 'dsn',
            value: '${{ ref:secretsclaim:secret_b:user }}',
          },
        ],
        error:
          /SecretsClaim\/secret_a template 'dsn': ref '\$\{\{ ref:secretsclaim:secret_b:user \}\}' points at another claim/,
      },
      {
        name: 'a ref to a key not declared in secrets[]',
        templates: [{ secretName: 'dsn', value: ref('missing') }],
        error:
          /SecretsClaim\/secret_a template 'dsn': ref '\$\{\{ ref:secretsclaim:secret_a:missing \}\}' uses key 'missing', which is not declared/,
      },
      {
        name: 'a template named like a pulled key, even with an identical value',
        templates: [{ secretName: 'user', value: ref('user') }],
        error:
          /SecretsClaim\/secret_a template 'user': key 'user' collides with a pulled secret/,
      },
      {
        name: 'duplicate template names',
        templates: [
          { secretName: 'dsn', value: ref('user') },
          { secretName: 'dsn', value: 'static' },
        ],
        error:
          /SecretsClaim\/secret_a template 'dsn': key 'dsn' is declared by more than one template/,
      },
      {
        name: 'a template named __proto__',
        templates: [{ secretName: '__proto__', value: ref('user') }],
        error:
          /SecretsClaim\/secret_a template '__proto__': '__proto__' is not a valid key name/,
      },
    ])('$name', async ({ templates, error }) => {
      await patchExternalSecrets(['user'], templates);

      await expect(renderExternalSecret()).rejects.toThrow(error);
    });

    it.each([
      { name: 'absent', value: {} },
      { name: 'empty', value: { secrets: [] } },
    ])(
      'templates with secrets[] $name, even with pushSecrets[]',
      async ({ value }) => {
        await context.applyPatches('secret_a', [
          {
            op: 'replace',
            path: EXTERNAL_SECRETS_PATH,
            value: {
              ...value,
              templates: [{ secretName: 'dsn', value: 'static' }],
            },
          },
        ]);

        await expect(renderExternalSecret()).rejects.toThrow(
          /SecretsClaim\/secret_a: externalSecrets.templates\[\] needs at least one entry in externalSecrets.secrets\[\]/,
        );
      },
    );

    it('lets a template reuse a pushSecrets[] name', async () => {
      await patchExternalSecrets(
        ['user'],
        [{ secretName: 'my-postgres', value: ref('user') }],
      );

      const target = (await renderExternalSecret()).spec.target;

      expect(target.template.data).toEqual({
        'my-postgres': '{{ index . "user" }}',
      });
    });
  });

  it.each(['bad key!', 'app.dsn'])(
    'rejects the template name %p in the claim schema',
    async (secretName) => {
      await patchExternalSecrets(['user'], [{ secretName, value: 'x' }]);

      const result = await validateClaimAgainstSchema({
        claimPath: await context.getFilePath('secret_a'),
        schemaType: 'SecretsClaim',
      });

      expect(result.valid).toBe(false);
    },
  );
});
