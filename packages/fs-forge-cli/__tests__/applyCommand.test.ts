import {
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { Command } from '@oclif/core';
import { captureOutput } from '@oclif/test';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import YAML from 'yaml';

jest.mock('../src/github/index', () => ({
  createGitHubApi: jest.fn(),
}));

import { createGitHubApi } from '../src/github/index';
import Apply from '../src/commands/apply';
import CreateDomain from '../src/commands/create/domain';
import { MemoryGitHubApi } from './fixtures/memoryGitHubApi';

const ROOT = process.cwd();
const FIXTURES = join(ROOT, '__tests__', 'fixtures');
const DOMAIN_FILE = join(FIXTURES, 'valid', 'domain.yaml');
const COMPONENT_FILE = join(FIXTURES, 'valid', 'component.yaml');
const INVALID_FILE = join(
  FIXTURES,
  'invalid',
  'component-missing-owner.yaml',
);
const UNKNOWN_KIND_FILE = join(FIXTURES, 'invalid', 'unknown-kind.yaml');
const NO_NAME_FILE = join(FIXTURES, 'invalid', 'no-name.yaml');
const SECRETS_FILE = join(FIXTURES, 'valid', 'secrets.yaml');
const BAD_FEATURE_ARGS_FILE = join(
  FIXTURES,
  'invalid',
  'component-feature-args.yaml',
);
const FEATURE_SOURCE = join(FIXTURES, 'feature-sources');

const COMPONENT_YAML = readFileSync(COMPONENT_FILE, 'utf8');

const MockCreateGitHubApi = createGitHubApi as unknown as jest.Mock;

const CLAIMS_MAP = {
  headers: { sha: 'map-sha' },
  claims: {
    'ComponentClaim-my-component': {
      filePath: 'components/my-component.yaml',
    },
  },
};

function mockClient() {
  const api = new MemoryGitHubApi();
  api.autoCompleteDispatches = true;
  for (const owner of ['my-org', 'env-org']) {
    const ref = { owner, repo: 'claims' };
    api.setDefaultBranch(ref, 'main');
    api.setBranchHeadSha(ref, 'main', 'base-sha');
    api.setFile(
      ref,
      'claims-map.json',
      JSON.stringify(CLAIMS_MAP),
      'map-file-sha',
    );
    api.setFile(
      ref,
      'claims/components/my-component.yaml',
      COMPONENT_YAML,
      'claim-sha',
    );
  }
  MockCreateGitHubApi.mockReturnValue(api);
  return api;
}

async function run(argv: string[]) {
  return captureOutput(() => Apply.run(argv, { root: ROOT }));
}

/** Workflow inputs without the run's random correlation id. */
function dispatchInputs(inputs: Record<string, string | boolean>) {
  return Object.fromEntries(
    Object.entries(inputs).filter(([key]) => key !== 'correlationId'),
  );
}

beforeAll(() => {
  delete process.env.FSCRT_ORG;
});

afterEach(() => {
  MockCreateGitHubApi.mockClear();
  process.exitCode = 0;
});

describe('fs-forge apply', () => {
  it('dry-runs a new claim: prints it and where it would create it', async () => {
    const api = mockClient();

    const { stdout, stderr, error } = await run([
      '-f',
      DOMAIN_FILE,
      '--org',
      'my-org',
    ]);

    expect(error).toBeUndefined();
    expect(stdout).toContain('kind: DomainClaim');
    expect(stdout).toContain('name: my-domain');
    expect(stderr).toBe(
      'Would create DomainClaim-my-domain at claims/domains/my-domain.yaml\n',
    );
    expect(api.committed).toEqual([]);
    expect(api.dispatched).toEqual([]);
  });

  it('commits a new claim exactly like create --commit', async () => {
    const api = mockClient();

    const applied = await run(['-f', DOMAIN_FILE, '--org', 'my-org', '--commit']);

    expect(applied.error).toBeUndefined();
    expect(applied.stdout).toContain('kind: DomainClaim');
    expect(applied.stderr).toContain('Provisioning...');
    expect(api.committed[0]).toEqual({
      ref: { owner: 'my-org', repo: 'claims' },
      path: 'claims/domains/my-domain.yaml',
      branch: 'fs-forge/DomainClaim-my-domain',
      message: 'DomainClaim-my-domain: update claim',
      content:
        'kind: DomainClaim\n' +
        'name: my-domain\n' +
        'owner: user:my-user\n' +
        'providers:\n' +
        '  catalog: {}\n' +
        'description: My domain\n',
    });

    // The equivalent `create --commit` lands the same commit and the same
    // workflow dispatch.
    const createApi = mockClient();
    const created = await captureOutput(() =>
      CreateDomain.run(
        [
          '--name',
          'my-domain',
          '--description',
          'My domain',
          '--owner',
          'user:my-user',
          '--providers.catalog.json',
          '{}',
          '--org',
          'my-org',
          '--commit',
        ],
        { root: ROOT },
      ),
    );
    expect(created.error).toBeUndefined();
    expect(createApi.committed[0]).toEqual(api.committed[0]);
    expect(createApi.dispatched[0].workflowId).toBe(
      api.dispatched[0].workflowId,
    );
    expect(createApi.dispatched[0].gitRef).toBe(api.dispatched[0].gitRef);
    expect(dispatchInputs(createApi.dispatched[0].inputs)).toEqual(
      dispatchInputs(api.dispatched[0].inputs),
    );
    expect(api.dispatched[0].inputs).toMatchObject({
      claimType: 'DomainClaim',
      claimName: 'my-domain',
    });
  });

  it('dry-runs an existing claim: says it would update it at its path', async () => {
    const api = mockClient();

    const { stdout, stderr, error } = await run([
      '-f',
      COMPONENT_FILE,
      '--org',
      'my-org',
    ]);

    expect(error).toBeUndefined();
    expect(stdout).toContain('name: my-component');
    expect(stderr).toBe(
      'Would update ComponentClaim-my-component at claims/components/my-component.yaml\n',
    );
    expect(api.committed).toEqual([]);
    expect(api.dispatched).toEqual([]);
  });

  it('commits an existing claim at its path with its sha', async () => {
    const api = mockClient();

    const applied = await run([
      '-f',
      COMPONENT_FILE,
      '--org',
      'my-org',
      '--commit',
    ]);

    expect(applied.error).toBeUndefined();
    expect(api.committed).toEqual([
      {
        ref: { owner: 'my-org', repo: 'claims' },
        path: 'claims/components/my-component.yaml',
        branch: 'fs-forge/ComponentClaim-my-component',
        message: 'ComponentClaim-my-component: update claim',
        content: expect.stringContaining('kind: ComponentClaim'),
        sha: 'claim-sha',
      },
    ]);
    expect(YAML.parse(api.committed[0].content)).toEqual(
      YAML.parse(COMPONENT_YAML),
    );
    expect(api.dispatched[0].inputs).toMatchObject({
      claimType: 'ComponentClaim',
      claimName: 'my-component',
    });
  });

  it('rejects an invalid claim file before any network call', async () => {
    const api = mockClient();

    const { error } = await run([
      '-f',
      INVALID_FILE,
      '--org',
      'my-org',
      '--commit',
    ]);

    expect(error?.message).toContain('owner');
    expect(MockCreateGitHubApi).not.toHaveBeenCalled();
    expect(api.calls).toEqual([]);
  });

  it('dry-runs a new path-required claim at the given --path', async () => {
    const api = mockClient();

    const { stderr, error } = await run([
      '-f',
      SECRETS_FILE,
      '--path',
      'claims/secrets/my-secret.yaml',
      '--org',
      'my-org',
    ]);

    expect(error).toBeUndefined();
    expect(stderr).toBe(
      'Would create SecretsClaim-my-secret at claims/secrets/my-secret.yaml\n',
    );
    expect(api.committed).toEqual([]);
  });

  it('commits a new SecretsClaim to the given --path', async () => {
    const api = mockClient();

    const applied = await run([
      '-f',
      SECRETS_FILE,
      '--path',
      'claims/secrets/my-secret.yaml',
      '--org',
      'my-org',
      '--commit',
    ]);

    expect(applied.error).toBeUndefined();
    expect(api.committed).toEqual([
      {
        ref: { owner: 'my-org', repo: 'claims' },
        path: 'claims/secrets/my-secret.yaml',
        branch: 'fs-forge/SecretsClaim-my-secret',
        message: 'SecretsClaim-my-secret: update claim',
        content: expect.stringContaining('kind: SecretsClaim'),
      },
    ]);
    expect(api.dispatched[0].inputs).toMatchObject({
      claimType: 'SecretsClaim',
      claimName: 'my-secret',
    });
  });

  it('rejects a new path-required claim without --path', async () => {
    const api = mockClient();

    const { error } = await run([
      '-f',
      SECRETS_FILE,
      '--org',
      'my-org',
      '--commit',
    ]);

    expect(error?.message).toBe(
      'SecretsClaim requires --path when committing',
    );
    expect(api.committed).toEqual([]);
    expect(api.dispatched).toEqual([]);
  });

  it('rejects a malformed --path on a dry run with no org', async () => {
    const api = mockClient();

    const { error } = await run(['-f', DOMAIN_FILE, '--path', '/etc/passwd']);

    expect(error?.message).toBe('--path must be a normalized claims/ path');
    expect(MockCreateGitHubApi).not.toHaveBeenCalled();
    expect(api.calls).toEqual([]);
  });

  it('rejects a malformed --path before any GitHub API call', async () => {
    const api = mockClient();

    const { error } = await run([
      '-f',
      SECRETS_FILE,
      '--path',
      '/etc/passwd',
      '--org',
      'my-org',
      '--commit',
    ]);

    expect(error?.message).toBe(
      '--path must be a normalized claims/ path ending in my-secret.yaml',
    );
    expect(MockCreateGitHubApi).not.toHaveBeenCalled();
    expect(api.calls).toEqual([]);
  });

  it('rejects a --path that differs from the existing claim path', async () => {    const api = mockClient();

    const { error } = await run([
      '-f',
      COMPONENT_FILE,
      '--path',
      'claims/components/other.yaml',
      '--org',
      'my-org',
      '--commit',
    ]);

    expect(error?.message).toBe(
      '--path claims/components/other.yaml does not match the existing claim path claims/components/my-component.yaml',
    );
    expect(api.committed).toEqual([]);
    expect(api.dispatched).toEqual([]);
  });

  it('rejects a mismatched --path on a dry run too', async () => {
    const api = mockClient();

    const { error } = await run([
      '-f',
      COMPONENT_FILE,
      '--path',
      'claims/components/other.yaml',
      '--org',
      'my-org',
    ]);

    expect(error?.message).toBe(
      '--path claims/components/other.yaml does not match the existing claim path claims/components/my-component.yaml',
    );
    expect(api.committed).toEqual([]);
  });

  it('accepts a --path equal to the existing claim path', async () => {
    const api = mockClient();

    const applied = await run([
      '-f',
      COMPONENT_FILE,
      '--path',
      'claims/components/my-component.yaml',
      '--org',
      'my-org',
      '--commit',
    ]);

    expect(applied.error).toBeUndefined();
    expect(api.committed[0]).toEqual(
      expect.objectContaining({
        path: 'claims/components/my-component.yaml',
        sha: 'claim-sha',
      }),
    );
  });

  it('rejects a claims map entry whose file holds another claim', async () => {
    const api = mockClient();
    // The map points this name at a file whose claim was renamed: committing
    // would overwrite the renamed claim under its own sha.
    api.setFile(
      { owner: 'my-org', repo: 'claims' },
      'claims/components/my-component.yaml',
      COMPONENT_YAML.replace('name: my-component', 'name: renamed'),
      'renamed-sha',
    );

    const { error } = await run([
      '-f',
      COMPONENT_FILE,
      '--org',
      'my-org',
      '--commit',
    ]);

    expect(error?.message).toBe(
      'Resolved claim identity does not match ComponentClaim-my-component',
    );
    expect(api.committed).toEqual([]);
  });

  it('rejects a malformed --path before resolving Feature schemas', async () => {
    const cache = mkdtempSync(join(tmpdir(), 'fs-forge-features-'));
    process.env.FS_FORGE_FEATURE_CACHE_DIR = cache;
    try {
      const { error } = await run([
        '-f',
        BAD_FEATURE_ARGS_FILE,
        '--path',
        '/etc/passwd',
        '--source',
        FEATURE_SOURCE,
        '--refresh',
        '--org',
        'my-org',
      ]);

      expect(error?.message).toBe('--path must be a normalized claims/ path');
      expect(readdirSync(cache)).toEqual([]);
    } finally {
      delete process.env.FS_FORGE_FEATURE_CACHE_DIR;
      rmSync(cache, { recursive: true, force: true });
    }
  });

  it('rejects a claim kind the registry does not know', async () => {
    const api = mockClient();

    const { error } = await run([
      '-f',
      UNKNOWN_KIND_FILE,
      '--org',
      'my-org',
      '--commit',
    ]);

    expect(error?.message).toBe('Unknown claim kind: FooClaim');
    expect(MockCreateGitHubApi).not.toHaveBeenCalled();
    expect(api.calls).toEqual([]);
  });

  it('rejects a claim file without a name', async () => {
    const { error } = await run(['-f', NO_NAME_FILE, '--org', 'my-org']);

    expect(error?.message).toBe(
      'Claim is missing the required "name" field',
    );
    expect(MockCreateGitHubApi).not.toHaveBeenCalled();
  });

  it('runs the same Feature checks as validate', async () => {
    const { error } = await run([
      '-f',
      BAD_FEATURE_ARGS_FILE,
      '--org',
      'my-org',
      '--source',
      FEATURE_SOURCE,
      '--refresh',
    ]);

    expect(error?.message).toContain('Feature feature_a');
    expect(MockCreateGitHubApi).not.toHaveBeenCalled();
  });
});
