import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import {Command, Config} from '@oclif/core';
import {captureOutput} from '@oclif/test';
import * as childProcess from 'child_process';
import {tmpdir} from 'os';
import {join} from 'path';
import YAML from 'yaml';

import CreateComponent from '../src/commands/create/component';
import FeaturesAdd from '../src/commands/features/add';
import FeaturesEdit from '../src/commands/features/edit';
import FeaturesList from '../src/commands/features/list';
import FeaturesRemove from '../src/commands/features/remove';
import Validate from '../src/commands/validate';
import CustomHelp from '../src/help';

jest.mock('child_process', () => ({execFileSync: jest.fn()}));

const ROOT = process.cwd();
const ORIGINAL_CACHE_DIR = process.env.FS_FORGE_FEATURE_CACHE_DIR;
const FEATURE_SOURCE = join(ROOT, '__tests__', 'fixtures', 'feature-sources');
const MALICIOUS_FEATURE_SOURCE = join(
  ROOT,
  '__tests__',
  'fixtures',
  'malicious-feature-source',
);
const INVALID_FEATURE_CACHE = join(
  ROOT,
  '__tests__',
  'fixtures',
  'invalid-feature-cache',
);
const FEATURE_SCHEMA_FLAGS = ['--source', FEATURE_SOURCE, '--refresh'];
const RELEASED_FEATURE_SOURCE = join(FEATURE_SOURCE, 'versioned');
const COMPONENT = join(ROOT, '__tests__', 'fixtures', 'valid', 'component.yaml');
const COMPONENT_WITH_FEATURES = join(
  ROOT,
  '__tests__',
  'fixtures',
  'valid',
  'component-with-features.yaml',
);
const COMPONENT_WITH_PINNED_FEATURE = join(
  ROOT,
  '__tests__',
  'fixtures',
  'valid',
  'component-feature-pinned-version.yaml',
);
const COMPONENT_WITH_PINNED_CURRENT = join(
  ROOT,
  '__tests__',
  'fixtures',
  'valid',
  'component-feature-pinned-current.yaml',
);
const COMPONENT_WITH_REF_PIN = join(
  ROOT,
  '__tests__',
  'fixtures',
  'valid',
  'component-feature-ref-pinned.yaml',
);
const COMPONENT_WITH_REF_TAG_PIN = join(
  ROOT,
  '__tests__',
  'fixtures',
  'valid',
  'component-feature-ref-tag-pinned.yaml',
);
const COMPONENT_WITH_ARRAY_ARGS = join(
  ROOT,
  '__tests__',
  'fixtures',
  'valid',
  'component-feature-array-args.yaml',
);

beforeAll(() => {
  process.env.FS_FORGE_FEATURE_CACHE_DIR = join(
    tmpdir(),
    `fs-forge-feature-cache-${process.pid}`,
  );
});

afterAll(() => {
  if (ORIGINAL_CACHE_DIR === undefined) {
    delete process.env.FS_FORGE_FEATURE_CACHE_DIR;
  } else {
    process.env.FS_FORGE_FEATURE_CACHE_DIR = ORIGINAL_CACHE_DIR;
  }
});

afterEach(() => {
  process.exitCode = 0;
});

async function run(command: Command.Class, argv: string[]) {
  return captureOutput(() => command.run(argv, {root: ROOT}));
}

describe('Feature CRUD', () => {
  it('adds a Feature using a native schema-derived arg flag', async () => {
    const {stdout, error} = await run(FeaturesAdd, [
      '-f',
      COMPONENT,
      '--name',
      'feature_a',
      '--version',
      '1.1.0',
      '--args.enabled',
      '--args.ratio',
      '1.5',
      ...FEATURE_SCHEMA_FLAGS,
    ]);

    expect(error).toBeUndefined();
    const claim = YAML.parse(stdout);
    expect(claim.providers.github.features).toEqual([
      {
        name: 'feature_a',
        version: '1.1.0',
        args: {
          enabled: true,
          ratio: 1.5,
          tags: ['stable'],
          weights: [1.5],
          retries: [3],
        },
      },
    ]);
  });

  it('edits one Feature without removing sibling references', async () => {
    const {stdout, error} = await run(FeaturesEdit, [
      '-f',
      COMPONENT_WITH_FEATURES,
      '--name',
      'feature_a',
      '--ref',
      'feature_a-v1.1.0',
      '--no-args.enabled',
      ...FEATURE_SCHEMA_FLAGS,
    ]);

    expect(error).toBeUndefined();
    const features = YAML.parse(stdout).providers.github.features;
    expect(features).toEqual([
      {name: 'feature_a', ref: 'feature_a-v1.1.0', args: {enabled: false}},
      {name: 'other', ref: 'main', args: {}},
    ]);
  });

  it('edits a Feature against the version the claim pins', async () => {
    const {stdout, error} = await run(FeaturesEdit, [
      '-f',
      COMPONENT_WITH_PINNED_FEATURE,
      '--name',
      'release_please',
      '--no-args.pinned_only',
      '--source',
      RELEASED_FEATURE_SOURCE,
      '--refresh',
    ]);

    expect(error).toBeUndefined();
    expect(YAML.parse(stdout).providers.github.features).toEqual([
      {
        name: 'release_please',
        version: '1.8.1',
        args: {pinned_only: false},
      },
    ]);
  });

  it('validates the merged args against the version the claim pins', async () => {
    const {error} = await run(FeaturesEdit, [
      '-f',
      COMPONENT_WITH_PINNED_FEATURE,
      '--name',
      'release_please',
      '--args.json',
      '{"current_only":"x"}',
      '--source',
      RELEASED_FEATURE_SOURCE,
      '--refresh',
    ]);

    expect(error?.message).toContain('must NOT have additional properties');
  });

  it('takes a negative number as the value of a pinned args flag', async () => {
    const {stdout, error} = await run(FeaturesEdit, [
      '--file',
      COMPONENT_WITH_PINNED_CURRENT,
      '--name',
      'release_please',
      '--args.current_only',
      '-1',
      '--source',
      RELEASED_FEATURE_SOURCE,
      '--refresh',
    ]);

    expect(error).toBeUndefined();
    expect(YAML.parse(stdout).providers.github.features).toEqual([
      {
        name: 'release_please',
        version: '2.0.0',
        args: {current_only: '-1'},
      },
    ]);
  });

  it('reads the file of an attached short flag value', async () => {
    const {stdout, error} = await run(FeaturesEdit, [
      `-f${COMPONENT_WITH_PINNED_CURRENT}`,
      '--name',
      'release_please',
      '--args.current_only',
      'ok',
      '--source',
      RELEASED_FEATURE_SOURCE,
      '--refresh',
    ]);

    expect(error).toBeUndefined();
    expect(YAML.parse(stdout).providers.github.features).toEqual([
      {
        name: 'release_please',
        version: '2.0.0',
        args: {current_only: 'ok'},
      },
    ]);
  });

  it('reads the target after the -- end-of-options separator', async () => {
    const {stdout, error} = await run(FeaturesEdit, [
      '--file',
      COMPONENT_WITH_PINNED_CURRENT,
      '--name',
      'release_please',
      '--args.current_only',
      'ok',
      '--source',
      RELEASED_FEATURE_SOURCE,
      '--refresh',
      '--',
    ]);

    expect(error).toBeUndefined();
    expect(YAML.parse(stdout).providers.github.features).toEqual([
      {
        name: 'release_please',
        version: '2.0.0',
        args: {current_only: 'ok'},
      },
    ]);
  });

  it('reads the COMPONENT positional after a --no-args flag', async () => {
    const env = process.env;
    const {FSCRT_ORG: org, FS_FORGE_CONFIG: config} = env;
    delete env.FSCRT_ORG;
    env.FS_FORGE_CONFIG = join(tmpdir(), 'fs-forge-missing-config.yaml');
    try {
      const {error} = await run(FeaturesEdit, [
        '--source',
        RELEASED_FEATURE_SOURCE,
        '--name',
        'release_please',
        '--no-args.pinned_only',
        'my-component',
      ]);

      expect(error?.message).toContain('--org or FSCRT_ORG is required');
    } finally {
      if (org === undefined) delete env.FSCRT_ORG;
      else env.FSCRT_ORG = org;
      if (config === undefined) delete env.FS_FORGE_CONFIG;
      else env.FS_FORGE_CONFIG = config;
    }
  });

  it('reads the org of a positional COMPONENT from FSCRT_ORG', async () => {
    const env = process.env;
    const {FSCRT_ORG: org, GITHUB_TOKEN: token} = env;
    const gh = childProcess.execFileSync as unknown as jest.Mock;
    gh.mockImplementation(() => {
      throw new Error('gh is not available');
    });
    env.FSCRT_ORG = 'acme';
    delete env.GITHUB_TOKEN;
    try {
      const {error} = await run(FeaturesEdit, [
        '--source',
        RELEASED_FEATURE_SOURCE,
        '--name',
        'release_please',
        'my-component',
      ]);

      expect(error?.message).toContain('GITHUB_TOKEN is required');
    } finally {
      gh.mockReset();
      if (org === undefined) delete env.FSCRT_ORG;
      else env.FSCRT_ORG = org;
      if (token === undefined) delete env.GITHUB_TOKEN;
      else env.GITHUB_TOKEN = token;
    }
  });

  it('reads the COMPONENT positional after a pinned-only boolean arg flag', async () => {
    const {error} = await run(FeaturesEdit, [
      '--args.pinned_only',
      'my-component',
      '--name',
      'release_please',
      '--source',
      RELEASED_FEATURE_SOURCE,
      '--refresh',
    ]);

    expect(error?.message).toContain('--org or FSCRT_ORG is required');
  });

  it('reads the file target after a pinned-only boolean arg flag', async () => {
    const {stdout, error} = await run(FeaturesEdit, [
      '--args.pinned_only',
      '--file',
      COMPONENT_WITH_PINNED_FEATURE,
      '--name',
      'release_please',
      '--source',
      RELEASED_FEATURE_SOURCE,
      '--refresh',
    ]);

    expect(error).toBeUndefined();
    expect(YAML.parse(stdout).providers.github.features).toEqual([
      {
        name: 'release_please',
        version: '1.8.1',
        args: {pinned_only: true},
      },
    ]);
  });

  it('reads a multiple args flag greedily, the way oclif does', async () => {
    const {stdout, error} = await run(FeaturesEdit, [
      '--file',
      COMPONENT_WITH_ARRAY_ARGS,
      '--name',
      'feature_a',
      '--args.tags',
      'alpha',
      'beta',
      ...FEATURE_SCHEMA_FLAGS,
    ]);

    expect(error).toBeUndefined();
    expect(YAML.parse(stdout).providers.github.features).toEqual([
      {name: 'feature_a', version: '1.1.0', args: {tags: ['alpha', 'beta']}},
    ]);
  });

  it('reads an explicit --file target whatever the args flag type is', async () => {
    // `setting` is a boolean in the index's 2.0.0 schema and a string in 1.8.1:
    // the pre-parse counts `hello` as the COMPONENT before the pin is known.
    const {stdout, error} = await run(FeaturesEdit, [
      '--file',
      COMPONENT_WITH_PINNED_FEATURE,
      '--name',
      'release_please',
      '--args.setting',
      'hello',
      '--source',
      RELEASED_FEATURE_SOURCE,
      '--refresh',
    ]);

    expect(error).toBeUndefined();
    expect(YAML.parse(stdout).providers.github.features).toEqual([
      {
        name: 'release_please',
        version: '1.8.1',
        args: {pinned_only: true, setting: 'hello'},
      },
    ]);
  });

  it('refuses to edit the claim preloaded for another target', async () => {
    // `pinned_only` is a boolean in the pinned 1.8.1 schema, so oclif reads
    // `value` as the COMPONENT; the pre-parse only knows 2.0.0, where the flag
    // is undeclared, and reads `value` as its value.
    const {stdout, error} = await run(FeaturesEdit, [
      '--file',
      COMPONENT_WITH_PINNED_FEATURE,
      '--args.pinned_only',
      'value',
      '--name',
      'release_please',
      '--source',
      RELEASED_FEATURE_SOURCE,
      '--refresh',
    ]);

    expect(stdout).toBe('');
    expect(error?.message).toContain('--version');
  });

  it('reads a COMPONENT positional that starts with a short flag letter', async () => {
    const {error} = await run(FeaturesEdit, [
      'offline',
      '--name',
      'release_please',
      '--source',
      RELEASED_FEATURE_SOURCE,
      '--refresh',
    ]);

    expect(error?.message).toContain('--org or FSCRT_ORG is required');
  });

  it('edits a Feature against the version a release-tag ref pins', async () => {
    const {stdout, error} = await run(FeaturesEdit, [
      '--file',
      COMPONENT_WITH_REF_TAG_PIN,
      '--name',
      'release_please',
      '--no-args.pinned_only',
      '--source',
      RELEASED_FEATURE_SOURCE,
      '--refresh',
    ]);

    expect(error).toBeUndefined();
    expect(YAML.parse(stdout).providers.github.features).toEqual([
      {
        name: 'release_please',
        ref: 'release_please-v1.8.1',
        args: {pinned_only: false, setting: 'released'},
      },
    ]);
  });

  it('refuses a branch ref the claim pins when editing', async () => {
    const {stdout, error} = await run(FeaturesEdit, [
      '--file',
      COMPONENT_WITH_REF_PIN,
      '--name',
      'release_please',
      '--args.current_only',
      'x',
      '--source',
      RELEASED_FEATURE_SOURCE,
      '--refresh',
    ]);

    expect(stdout).toBe('');
    expect(error?.message).toContain('Feature release_please: ref main');
    expect(error?.message).toContain('has no published schema');
  });

  it('resolves the args of --version over the version the claim pins', async () => {
    const {error} = await run(FeaturesEdit, [
      '-f',
      COMPONENT_WITH_PINNED_FEATURE,
      '--name',
      'release_please',
      '--version',
      '2.0.0',
      '--no-args.pinned_only',
      '--source',
      RELEASED_FEATURE_SOURCE,
      '--refresh',
    ]);

    expect(error?.message).toContain('Nonexistent flag: --no-args.pinned_only');
  });

  it('resolves a moving major --ref pin to its published version', async () => {
    const {stdout, error} = await run(FeaturesAdd, [
      '-f',
      COMPONENT,
      '--name',
      'release_please',
      '--ref',
      'release_please-v1',
      '--args.pinned_only',
      '--source',
      RELEASED_FEATURE_SOURCE,
      '--refresh',
    ]);

    expect(error).toBeUndefined();
    expect(YAML.parse(stdout).providers.github.features).toEqual([
      {name: 'release_please', ref: 'release_please-v1', args: {pinned_only: true}},
    ]);
  });

  it('refuses a branch --ref pin in add', async () => {
    const {stdout, error} = await run(FeaturesAdd, [
      '-f',
      COMPONENT,
      '--name',
      'release_please',
      '--ref',
      'main',
      '--args.current_only',
      'x',
      '--source',
      RELEASED_FEATURE_SOURCE,
      '--refresh',
    ]);

    expect(stdout).toBe('');
    expect(error?.message).toContain('Feature release_please: ref main');
    expect(error?.message).toContain('--version');
  });

  it('carries existing args instead of applying schema defaults on edit', async () => {
    const {stdout, error} = await run(FeaturesEdit, [
      '-f',
      COMPONENT_WITH_FEATURES,
      '--name',
      'feature_a',
      '--ref',
      'feature_a-v1.1.0',
      ...FEATURE_SCHEMA_FLAGS,
    ]);

    expect(error).toBeUndefined();
    expect(YAML.parse(stdout).providers.github.features[0].args).toEqual({
      enabled: true,
    });
  });

  it('removes one Feature and lists the remaining references without a source', async () => {
    const removed = await run(FeaturesRemove, [
      '-f',
      COMPONENT_WITH_FEATURES,
      '--name',
      'feature_a',
      '--json',
    ]);
    expect(removed.error).toBeUndefined();
    expect(JSON.parse(removed.stdout).providers.github.features).toEqual([
      {name: 'other', ref: 'main', args: {}},
    ]);

    const listed = await run(FeaturesList, [
      '-f',
      COMPONENT_WITH_FEATURES,
      '--json',
    ]);
    expect(listed.error).toBeUndefined();
    expect(JSON.parse(listed.stdout)).toHaveLength(2);
  });

  it('enforces Feature existence and ComponentClaim identity', async () => {
    const duplicate = await run(FeaturesAdd, [
      '-f',
      COMPONENT_WITH_FEATURES,
      '--name',
      'feature_a',
      '--version',
      '1.1.0',
      ...FEATURE_SCHEMA_FLAGS,
    ]);
    expect(duplicate.error?.message).toContain('Feature already exists');

    const missing = await run(FeaturesRemove, [
      '-f',
      COMPONENT,
      '--name',
      'feature_a',
    ]);
    expect(missing.error?.message).toContain('Feature not found');

    const group = join(ROOT, '__tests__', 'fixtures', 'valid', 'group.yaml');
    const wrongKind = await run(FeaturesRemove, [
      '-f',
      group,
      '--name',
      'feature_a',
    ]);
    expect(wrongKind.error?.message).toContain(
      'Feature operations require a ComponentClaim',
    );
  });

  it('refreshes and reuses the pinned Feature schema cache', async () => {
    const previousCache = process.env.FS_FORGE_FEATURE_CACHE_DIR;
    process.env.FS_FORGE_FEATURE_CACHE_DIR = join(
      tmpdir(),
      `fs-forge-feature-cache-${process.pid}`,
    );
    const source = FEATURE_SOURCE;
    try {
      const refreshed = await run(FeaturesAdd, [
        '-f',
        COMPONENT,
        '--name',
        'feature_a',
        '--version',
        '1.1.0',
        '--args.enabled',
        '--source',
        source,
        '--refresh',
      ]);
      expect(refreshed.error).toBeUndefined();

      const cached = await run(FeaturesAdd, [
        '-f',
        COMPONENT,
        '--name',
        'feature_a',
        '--version',
        '1.1.0',
        '--args.enabled',
        '--source',
        join(source, 'missing'),
      ]);
      expect(cached.error).toBeUndefined();
    } finally {
      process.env.FS_FORGE_FEATURE_CACHE_DIR = previousCache;
    }
  });

  it('refetches a corrupted Feature schema cache entry', async () => {
    const previousCache = process.env.FS_FORGE_FEATURE_CACHE_DIR;
    process.env.FS_FORGE_FEATURE_CACHE_DIR = INVALID_FEATURE_CACHE;
    try {
      const {error} = await run(FeaturesAdd, [
        '-f',
        COMPONENT,
        '--name',
        'feature_a',
        '--version',
        '1.1.0',
        '--source',
        join(FEATURE_SOURCE, 'missing'),
      ]);
      expect(error?.message).toContain('Unable to read feature source');
      expect(error?.message).not.toContain('cached schema');
    } finally {
      process.env.FS_FORGE_FEATURE_CACHE_DIR = previousCache;
    }
  });

  it('reports a missing source value before resolving a schema', async () => {
    const {error} = await run(FeaturesAdd, [
      '-f',
      COMPONENT,
      '--name',
      'feature_a',
      '--version',
      '1.1.0',
      '--source',
      '--refresh',
    ]);

    expect(error?.message).toContain('Flag --source expects a value');
  });

  it('does not retain schema-derived flags between Feature runs', async () => {
    await run(FeaturesAdd, [
      '-f',
      COMPONENT,
      '--name',
      'feature_a',
      '--version',
      '1.1.0',
      ...FEATURE_SCHEMA_FLAGS,
    ]);
    const {error} = await run(FeaturesAdd, [
      '-f',
      COMPONENT,
      '--name',
      'malicious',
      '--version',
      '1.0.0',
      '--args.enabled',
      '--source',
      MALICIOUS_FEATURE_SOURCE,
      '--refresh',
    ]);

    expect(error?.message).toContain('Nonexistent flag: --args.enabled');
  });

  it('lists the index-current args flags for edit help without a claim', async () => {
    const config = await Config.load({root: ROOT});
    const command = config.findCommand('features:edit', {must: true});
    command.flags = FeaturesEdit.flags;
    command.load = async () => FeaturesEdit;
    const {stdout, error} = await captureOutput(() =>
      new CustomHelp(config).showHelp([
        'features',
        'edit',
        '--help',
        '--name',
        'release_please',
        '--source',
        RELEASED_FEATURE_SOURCE,
        '--refresh',
      ]),
    );

    expect(error).toBeUndefined();
    expect(stdout).toContain('--args.current_only');
    expect(stdout).not.toContain('--args.pinned_only');
  });

  it('states which version the listed args flags come from in edit help', async () => {
    const config = await Config.load({root: ROOT});
    const command = config.findCommand('features:edit', {must: true});
    command.flags = FeaturesEdit.flags;
    command.load = async () => FeaturesEdit;
    const {stdout, error} = await captureOutput(() =>
      new CustomHelp(config).showHelp([
        'features',
        'edit',
        '--help',
        '--name',
        'release_please',
        '--source',
        RELEASED_FEATURE_SOURCE,
        '--refresh',
      ]),
    );

    expect(error).toBeUndefined();
    expect(stdout.replace(/\s+/g, ' ')).toContain(
      'Those flags come from the Feature index current version; the pinned version is resolved when the command runs.',
    );
  });

  it('does not retain schema-derived flags between help runs', async () => {
    const config = await Config.load({root: ROOT});
    const command = config.findCommand('features:add', {must: true});
    command.flags = FeaturesAdd.flags;
    command.load = async () => FeaturesAdd;
    const help = new CustomHelp(config);

    await captureOutput(() =>
      help.showHelp([
        'features',
        'add',
        '--help',
        '--name',
        'feature_a',
        '--source',
        FEATURE_SOURCE,
        '--refresh',
      ]),
    );
    const {stdout} = await captureOutput(() =>
      help.showHelp([
        'features',
        'add',
        '--help',
        '--name',
        'malicious',
        '--source',
        MALICIOUS_FEATURE_SOURCE,
        '--refresh',
      ]),
    );

    expect(stdout).not.toContain('--args.enabled');
  });

  it('serializes the complete create command surface as JSON help', async () => {
    const config = await Config.load({root: ROOT});
    const command = config.findCommand('create:component', {must: true});
    command.flags = CreateComponent.flags;
    command.load = async () => CreateComponent;
    const {stdout} = await captureOutput(() =>
      new CustomHelp(config).showHelp([
        'create',
        'component',
        '--help',
        '--json',
      ]),
    );
    const help = JSON.parse(stdout);

    expect(help.flags.map(({path}: {path: string}) => path)).toEqual(
      expect.arrayContaining([
        'name',
        'feature',
        'diff',
        'show-defaults',
        'json',
      ]),
    );
    expect(help.flags.map(({path}: {path: string}) => path)).not.toContain(
      'ascii',
    );
    expect(help.flags.map(({path}: {path: string}) => path)).not.toContain(
      'kind',
    );
    expect(
      help.flags.find(
        ({path}: {path: string}) => path === 'providers.github.name',
      ),
    ).toMatchObject({required: false, conditionalRequired: true});
  });

  it('serializes Feature target and pin relationships as JSON help', async () => {
    const config = await Config.load({root: ROOT});
    const command = config.findCommand('features:add', {must: true});
    command.flags = FeaturesAdd.flags;
    command.load = async () => FeaturesAdd;
    const {stdout} = await captureOutput(() =>
      new CustomHelp(config).showHelp([
        'features',
        'add',
        '--help',
        '--json',
      ]),
    );
    const help = JSON.parse(stdout);

    expect(help.args).toEqual([
      expect.objectContaining({name: 'component', required: false}),
    ]);
    expect(help.relationships).toContainEqual({
      type: 'exactlyOne',
      args: ['component'],
      flags: ['file'],
    });
    expect(
      help.flags.find(({path}: {path: string}) => path === 'version'),
    ).toMatchObject({exactlyOne: ['version', 'ref']});
  });

  it('attaches an inline Feature while creating a ComponentClaim', async () => {
    const {stdout, error} = await run(CreateComponent, [
      '--name',
      'inline-component',
      '--owner',
      'group:platform',
      '--providers.github.name',
      'inline-component',
      '--providers.github.org',
      'my-org',
      '--providers.github.sync.enabled',
      '--providers.github.technology.stack',
      'node',
      '--providers.github.technology.version',
      '20',
      '--providers.github.branchStrategy.name',
      'gitflow',
      '--providers.github.visibility',
      'private',
      '--feature',
      'feature_a#main:{"enabled":true}',
    ]);

    expect(error).toBeUndefined();
    expect(stdout).toContain('name: feature_a');
    expect(stdout).toContain('ref: main');
    expect(stdout).toContain('enabled: true');
  });

  it('deep-validates attached Feature args', async () => {
    const invalid = join(
      ROOT,
      '__tests__',
      'fixtures',
      'invalid',
      'component-feature-args.yaml',
    );
    const {stdout, error} = await run(Validate, [
      '-f',
      invalid,
      ...FEATURE_SCHEMA_FLAGS,
    ]);

    expect(error).toBeDefined();
    expect(JSON.parse(stdout)[0]).toMatchObject({
      kind: 'ComponentClaim',
      valid: false,
    });
    expect(stdout).toContain('Feature feature_a');
  });

  it('deep-validates attached Feature args against the pinned version', async () => {
    const pinned = join(
      ROOT,
      '__tests__',
      'fixtures',
      'valid',
      'component-feature-pinned-version.yaml',
    );
    const {stdout, error} = await run(Validate, [
      '-f',
      pinned,
      '--source',
      RELEASED_FEATURE_SOURCE,
    ]);
    const [result] = JSON.parse(stdout);

    expect(error).toBeUndefined();
    expect(result).toMatchObject({kind: 'ComponentClaim', valid: true});
    expect(result.errors).toEqual([]);
  });

  it('deep-validates attached Feature args against the version a release-tag ref pins', async () => {
    const {stdout, error} = await run(Validate, [
      '-f',
      COMPONENT_WITH_REF_TAG_PIN,
      '--source',
      RELEASED_FEATURE_SOURCE,
    ]);
    const [result] = JSON.parse(stdout);

    expect(error).toBeUndefined();
    expect(result).toMatchObject({kind: 'ComponentClaim', valid: true});
    expect(result.errors).toEqual([]);
  });

  it('deep-validates a claim whose ref pin is not a release tag as invalid', async () => {
    const {stdout, error} = await run(Validate, [
      '-f',
      COMPONENT_WITH_REF_PIN,
      '--source',
      RELEASED_FEATURE_SOURCE,
    ]);
    const [result] = JSON.parse(stdout);

    expect(error).toBeDefined();
    expect(result).toMatchObject({kind: 'ComponentClaim', valid: false});
    expect(result.errors.join('\n')).toContain(
      'Feature release_please: ref main has no published schema',
    );
    expect(result.errors.join('\n')).toContain('--version');
  });

  it('preserves structural errors for malformed Feature references', async () => {
    const invalid = join(
      ROOT,
      '__tests__',
      'fixtures',
      'invalid',
      'component-malformed-features.yaml',
    );
    const {stdout, error} = await run(Validate, ['-f', invalid]);
    const result = JSON.parse(stdout)[0];

    expect(error).toBeDefined();
    expect(result).toMatchObject({kind: 'ComponentClaim', valid: false});
    expect(result.errors).toContain(
      '/providers/github/features must be array',
    );
    expect(result.errors).toContain(
      'providers.github.features must be an array',
    );
  });

  it('rejects prototype-polluting schema-derived paths', async () => {
    const {error} = await run(FeaturesAdd, [
      '-f',
      COMPONENT,
      '--name',
      'malicious',
      '--version',
      '1.0.0',
      '--args.__proto__.polluted',
      'yes',
      '--source',
      MALICIOUS_FEATURE_SOURCE,
      '--refresh',
    ]);

    expect(error?.message).toContain('Invalid flag path');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('rejects args that do not match the resolved Feature schema', async () => {
    const {error} = await run(FeaturesAdd, [
      '-f',
      COMPONENT,
      '--name',
      'feature_a',
      '--version',
      '1.1.0',
      '--args.json',
      '{"enabled":"yes"}',
      ...FEATURE_SCHEMA_FLAGS,
    ]);

    expect(error?.message).toContain('must be boolean');
  });
});
