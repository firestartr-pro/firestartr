import { afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { Command, Config } from '@oclif/core';
import { captureOutput } from '@oclif/test';

jest.mock('../src/github/index', () => ({
  createGitHubApi: jest.fn(),
}));

import CreateArgoDeploy from '../src/commands/create/argodeploy';
import CreateComponent from '../src/commands/create/component';
import CreateGroup from '../src/commands/create/group';
import { runClaimCreation } from '../src/mutations/creation';
import { createGitHubApi } from '../src/github/index';
import { MemoryGitHubApi } from './fixtures/memoryGitHubApi';

import type { ClaimCreationOptions } from '../src/mutations/creation';

const ORIGINAL_ORG = process.env.FSCRT_ORG;
const ROOT = process.cwd();

const GROUP_CLAIM = {
  kind: 'GroupClaim',
  name: 'example',
  providers: {},
};

const GROUP_YAML = 'kind: GroupClaim\nname: example\nproviders: {}\n';

const DEFAULTS_YAML = [
  'GroupClaim:',
  '  platformOwner: group:firestartr-test-platform-team',
  '',
].join('\n');

const MockCreateGitHubApi = createGitHubApi as unknown as jest.Mock;

function mockClaimsRepo(defaultsYaml: string | null): MemoryGitHubApi {
  const api = new MemoryGitHubApi();
  api.autoCompleteDispatches = true;
  const ref = { owner: 'my-org', repo: 'claims' };
  api.setDefaultBranch(ref, 'main');
  api.setBranchHeadSha(ref, 'main', 'base-sha');
  api.setFile(
    ref,
    'claims-map.json',
    JSON.stringify({ headers: { sha: 'map-sha' }, claims: {} }),
    'map-file-sha',
  );
  if (defaultsYaml) {
    api.setFile(ref, 'claims/claims_defaults.yaml', defaultsYaml);
  }
  MockCreateGitHubApi.mockReturnValue(api);
  return api;
}

async function create(options: Partial<ClaimCreationOptions> = {}) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const result = await runClaimCreation({
    kind: 'GroupClaim',
    name: 'example',
    claim: GROUP_CLAIM,
    presentation: {},
    origins: { flagPaths: ['name'], defaultPaths: [] },
    writeOutput: (output) => stdout.push(output),
    writeDiagnostic: (output) => stderr.push(output),
    ...options,
  });
  return { result, stdout, stderr, diagnostic: stderr.join('') };
}

type CommandClass = typeof Command &
  (new (argv: string[], config: Config) => Command);

/** Runs a generated create command; oclif's own `this.log` escapes stderr capture. */
async function run(command: CommandClass, ...flags: string[]) {
  const previousExitCode = process.exitCode;
  process.exitCode = undefined;
  try {
    return await captureOutput(() => command.run(flags, { root: ROOT }));
  } finally {
    process.exitCode = previousExitCode;
  }
}

interface ClaimFieldJson {
  path: string;
  value: unknown;
  origin: string;
}

/** Argodeploy flags that build a chart, so the conditional defaults apply. */
const ARGO_CHART_FLAGS = [
  '--name',
  'demo',
  '--providers.argocd.name',
  'demo',
  '--providers.argocd.chart.name',
  'chart',
  '--providers.argocd.chart.version',
  '1.0.0',
  '--providers.argocd.chart.source',
  'oci://registry/chart',
];

async function argoOciField(...flags: string[]): Promise<ClaimFieldJson> {
  const { error, stderr } = await run(
    CreateArgoDeploy,
    ...ARGO_CHART_FLAGS,
    ...flags,
    '--diff',
    '--json',
  );
  expect(error).toBeUndefined();
  const fields: ClaimFieldJson[] = JSON.parse(stderr).fields;
  const field = fields.find(
    (candidate) => candidate.path === 'providers.argocd.chart.oci',
  );
  if (!field) throw new Error('providers.argocd.chart.oci is missing');
  return field;
}

beforeAll(() => {
  delete process.env.FSCRT_ORG;
});

afterEach(() => {
  MockCreateGitHubApi.mockClear();
  if (ORIGINAL_ORG === undefined) {
    delete process.env.FSCRT_ORG;
  } else {
    process.env.FSCRT_ORG = ORIGINAL_ORG;
  }
});

describe('create presentation', () => {
  it('prints the claim and no diagnostic without presentation flags', async () => {
    const { result, stdout, stderr } = await create();

    expect(result.output).toBe(GROUP_YAML);
    expect(stdout).toEqual([GROUP_YAML]);
    expect(stderr).toEqual([]);
    expect(MockCreateGitHubApi).not.toHaveBeenCalled();
  });

  it('diffs the claim against an empty claim with --diff', async () => {
    const { stdout, diagnostic } = await create({
      presentation: { diff: true },
    });

    expect(stdout).toEqual([GROUP_YAML]);
    expect(diagnostic).toBe(
      [
        '- {}',
        '+ kind: GroupClaim',
        '+ name: example',
        '+ providers: {}',
        '',
      ].join('\n'),
    );
    expect(MockCreateGitHubApi).not.toHaveBeenCalled();
  });

  it('labels each field with its origin in the --show-defaults diff', async () => {
    mockClaimsRepo(DEFAULTS_YAML);

    const { result, stdout, diagnostic } = await create({
      org: 'my-org',
      presentation: { showDefaults: true },
    });

    expect(result.output).toBe(GROUP_YAML);
    expect(stdout).toEqual([GROUP_YAML]);
    expect(diagnostic).toContain('- {}');
    expect(diagnostic).toContain('+ kind: GroupClaim # derived');
    expect(diagnostic).toContain('+ name: example # flag');
    expect(diagnostic).toContain('+ providers: {} # derived');
    expect(diagnostic).toContain(
      '+ platformOwner: group:firestartr-test-platform-team # org-default',
    );
  });

  it('publishes the claim without org defaults with --commit --show-defaults', async () => {
    const api = mockClaimsRepo(DEFAULTS_YAML);

    const { result, stdout, diagnostic } = await create({
      org: 'my-org',
      commit: true,
      presentation: { showDefaults: true },
    });

    expect(result.output).toBe(GROUP_YAML);
    expect(stdout).toEqual([GROUP_YAML]);
    expect(api.committed[0]).toEqual(
      expect.objectContaining({
        path: 'claims/groups/example.yaml',
        content: GROUP_YAML,
      }),
    );
    expect(diagnostic).toContain(
      '+ platformOwner: group:firestartr-test-platform-team # org-default',
    );
  });

  it('emits the field list with origins as JSON with --json --diff', async () => {
    const { stdout, diagnostic } = await create({
      presentation: { diff: true, json: true },
    });

    expect(stdout).toEqual([GROUP_YAML]);
    expect(JSON.parse(diagnostic)).toEqual({
      fields: [
        { path: 'kind', value: 'GroupClaim', origin: 'derived' },
        { path: 'name', value: 'example', origin: 'flag' },
        { path: 'providers', value: {}, origin: 'derived' },
      ],
    });
  });

  it('adds org-default fields to the JSON with --json --show-defaults', async () => {
    mockClaimsRepo(DEFAULTS_YAML);

    const { stdout, diagnostic } = await create({
      org: 'my-org',
      presentation: { showDefaults: true, json: true },
    });

    expect(stdout).toEqual([GROUP_YAML]);
    expect(JSON.parse(diagnostic)).toEqual({
      fields: [
        { path: 'kind', value: 'GroupClaim', origin: 'derived' },
        { path: 'name', value: 'example', origin: 'flag' },
        { path: 'providers', value: {}, origin: 'derived' },
        {
          path: 'platformOwner',
          value: 'group:firestartr-test-platform-team',
          origin: 'org-default',
        },
      ],
    });
  });

  it('shows no org-default field when the repo has no defaults file', async () => {
    mockClaimsRepo(null);

    const { diagnostic } = await create({
      org: 'my-org',
      presentation: { showDefaults: true, json: true },
    });

    expect(JSON.parse(diagnostic).fields).toEqual([
      { path: 'kind', value: 'GroupClaim', origin: 'derived' },
      { path: 'name', value: 'example', origin: 'flag' },
      { path: 'providers', value: {}, origin: 'derived' },
    ]);
  });

  it('requires an org for --show-defaults', async () => {
    await expect(
      create({ presentation: { showDefaults: true } }),
    ).rejects.toThrow('--org or FSCRT_ORG is required');
    expect(MockCreateGitHubApi).not.toHaveBeenCalled();
  });

  it('requires --diff or --show-defaults for --json', async () => {
    await expect(create({ presentation: { json: true } })).rejects.toThrow(
      '--json requires --diff or --show-defaults',
    );
  });
});

describe('create presentation flags', () => {
  it('wires --diff through the generated command', async () => {
    const { error, stderr } = await run(CreateGroup, '--name', 'example', '--diff');

    expect(error).toBeUndefined();
    expect(stderr).toBe(
      [
        '- {}',
        '+ kind: GroupClaim',
        '+ name: example',
        '+ providers: {}',
        '',
      ].join('\n'),
    );
  });

  it('labels a --feature value as a flag through the generated command', async () => {
    const { error, stderr } = await run(
      CreateComponent,
      '--name',
      'demo',
      '--owner',
      'group:platform',
      '--providers.github.name',
      'demo',
      '--providers.github.org',
      'my-org',
      '--providers.github.visibility',
      'private',
      '--providers.github.branchStrategy.name',
      'gitflow',
      '--feature',
      'my-feat@1.0.0:{}',
      '--diff',
      '--json',
    );

    expect(error).toBeUndefined();
    const fields: Array<{ path: string; origin: string }> = JSON.parse(
      stderr,
    ).fields;
    expect(
      fields.find((field) => field.path === 'providers.github.features')
        ?.origin,
    ).toBe('flag');
  });

  // Depends on oclif marking every absent flag `setFromDefault` (parser/parse.js:420 compares `typeof …` with `undefined`, always true), so an oclif bump that stops doing that fails here.
  it('labels a conditional schema default through the generated command', async () => {
    expect(await argoOciField()).toEqual({
      path: 'providers.argocd.chart.oci',
      value: false,
      origin: 'schema-default',
    });
  });

  it('keeps an explicit conditional default a flag through the generated command', async () => {
    expect(await argoOciField('--providers.argocd.chart.oci')).toEqual({
      path: 'providers.argocd.chart.oci',
      value: true,
      origin: 'flag',
    });
    expect(await argoOciField('--no-providers.argocd.chart.oci')).toEqual({
      path: 'providers.argocd.chart.oci',
      value: false,
      origin: 'flag',
    });
  });

  it('tells a passed flag from an org default through the generated command', async () => {
    mockClaimsRepo(DEFAULTS_YAML);

    const { error, stderr } = await run(
      CreateGroup,
      '--name',
      'example',
      '--show-defaults',
      '--org',
      'my-org',
    );

    expect(error).toBeUndefined();
    expect(stderr).toContain('+ name: example # flag');
    expect(stderr).toContain('+ providers: {} # derived');
    expect(stderr).toContain(
      '+ platformOwner: group:firestartr-test-platform-team # org-default',
    );
  });
});
