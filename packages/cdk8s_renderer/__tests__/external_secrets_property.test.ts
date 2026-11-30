import common from 'catalog_common';

import { ClaimValidation } from '../src/claims';

import {
  createTestContext,
  RendererTestContext,
  rendererTestFixtures,
} from './auxiliar';

const SECRETS_PATH = '/providers/external_secrets/externalSecrets/secrets';

function findExternalSecret(renderedMap: Record<string, any>): any {
  return Object.values(renderedMap).find(
    (cr: any) => cr.kind === 'ExternalSecret',
  );
}

describe('SecretsClaim externalSecrets.secrets[].property', () => {
  let context: RendererTestContext;

  beforeEach(async () => {
    context = await createTestContext({
      onlyFiles: ['secret_a', 'system_a', 'domain_a', 'user_a', 'group_a'],
    });
  });

  afterEach(async () => {
    await context.destroy();
  });

  async function patchSecrets(secrets: any[]) {
    await context.applyPatches('secret_a', [
      { op: 'replace', path: SECRETS_PATH, value: secrets },
    ]);
  }

  async function validate(): Promise<void> {
    const claim: string = await context.getFile('secret_a');

    ClaimValidation.validateClaim(
      common.io.fromYaml(claim),
      'firestartr.dev://common/SecretsClaim',
    );
  }

  it('accepts a non-empty property', async () => {
    await patchSecrets([
      {
        secretName: 'kevin_token',
        remoteRef: 'creds',
        property: 'users.kevin.token',
      },
    ]);

    await expect(validate()).resolves.toBeUndefined();
  });

  it('rejects an empty property', async () => {
    await patchSecrets([
      { secretName: 'kevin_token', remoteRef: 'creds', property: '' },
    ]);

    await expect(validate()).rejects.toBeDefined();
  });

  it('renders remoteRef.property when it is set', async () => {
    await patchSecrets([
      {
        secretName: 'kevin_token',
        remoteRef: 'creds',
        property: 'users.kevin.token',
      },
      { secretName: 'creds_type', remoteRef: 'creds', property: 'type' },
    ]);

    const { renderedMap } = await context.renderClaims(
      { claimRefs: ['SecretsClaim-secret_a'] },
      { crsPath: rendererTestFixtures.noCrs },
    );

    expect(findExternalSecret(renderedMap).spec.data).toEqual([
      {
        secretKey: 'kevin_token',
        remoteRef: { key: 'creds', property: 'users.kevin.token' },
      },
      {
        secretKey: 'creds_type',
        remoteRef: { key: 'creds', property: 'type' },
      },
    ]);
  });

  it('renders exactly as before when property is absent', async () => {
    await patchSecrets([
      { secretName: 'rds_conn', remoteRef: 'rds_conn' },
      { secretName: 'no_ref' },
    ]);

    const { renderedMap } = await context.renderClaims(
      { claimRefs: ['SecretsClaim-secret_a'] },
      { crsPath: rendererTestFixtures.noCrs },
    );

    const data = findExternalSecret(renderedMap).spec.data;

    expect(data).toEqual([
      { secretKey: 'rds_conn', remoteRef: { key: 'rds_conn' } },
      { secretKey: 'no_ref', remoteRef: { key: 'no_ref' } },
    ]);

    for (const entry of data) {
      expect(Object.keys(entry.remoteRef)).toEqual(['key']);
    }
  });
});
