import {afterAll, beforeEach, describe, expect, it} from '@jest/globals';
import {mkdtemp} from 'fs/promises';
import {tmpdir} from 'os';
import {join} from 'path';

import {extractFeatureMajor} from '../src/app/render/shared';
import {resolveFeatureSchema, validateFeatureArgs} from '../src/utils/featureSchema';

const FEATURE_SOURCES = join(
  process.cwd(),
  '__tests__',
  'fixtures',
  'feature-sources',
);
// The Feature is at 2.0.0: its index lists 2.0.0 and both versions are
// published, so only the requested version can explain the schema returned.
const RELEASED_SOURCE = join(FEATURE_SOURCES, 'versioned');
// The same Feature as it was indexed before 2.0.0 was released.
const PREVIOUS_SOURCE = join(FEATURE_SOURCES, 'versioned-previous');
const ORIGINAL_CACHE_DIR = process.env.FS_FORGE_FEATURE_CACHE_DIR;

beforeEach(async () => {
  process.env.FS_FORGE_FEATURE_CACHE_DIR = await mkdtemp(
    join(tmpdir(), 'fs-forge-feature-schema-'),
  );
});

afterAll(() => {
  if (ORIGINAL_CACHE_DIR === undefined) {
    delete process.env.FS_FORGE_FEATURE_CACHE_DIR;
  } else {
    process.env.FS_FORGE_FEATURE_CACHE_DIR = ORIGINAL_CACHE_DIR;
  }
});

describe('resolveFeatureSchema', () => {
  it('resolves the pinned version when the index lists another one', async () => {
    const schema = await resolveFeatureSchema(
      RELEASED_SOURCE,
      'release_please',
      {version: '1.8.1'},
    );

    expect(schema.version).toBe('1.8.1');
    expect(schema.properties).toEqual({
      pinned_only: {
        type: 'boolean',
        description: 'Arg only release_please 1.8.1 accepts',
      },
      setting: {
        type: 'string',
        description: 'Arg whose type changed in release_please 2.0.0',
      },
    });
  });

  it('resolves the version a release-tag ref names', async () => {
    expect(extractFeatureMajor({ref: 'release_please-v1.8.1'}, 'release_please')).toBe(1);
    const schema = await resolveFeatureSchema(
      RELEASED_SOURCE,
      'release_please',
      {ref: 'release_please-v1.8.1'},
    );

    expect(schema.version).toBe('1.8.1');
  });

  it('resolves a moving major ref to the highest published version', async () => {
    expect(extractFeatureMajor({ref: 'release_please-v1'}, 'release_please')).toBe(1);
    const older = await resolveFeatureSchema(
      RELEASED_SOURCE,
      'release_please',
      {ref: 'release_please-v1'},
    );
    const current = await resolveFeatureSchema(
      RELEASED_SOURCE,
      'release_please',
      {ref: 'release_please-v2'},
    );

    expect(older.version).toBe('1.8.1');
    expect(current.version).toBe('2.0.0');
  });

  it.each([
    'v1',
    '1.2',
    '1.8.1',
    'another-v1',
    'release_please-v1.8',
    'release_please-v1.8.1.0',
  ])('does not treat %s as a release tag in rendering or schema lookup', async ref => {
    expect(extractFeatureMajor({ref}, 'release_please')).toBeUndefined();
    await expect(
      resolveFeatureSchema(RELEASED_SOURCE, 'release_please', {ref}),
    ).rejects.toThrow('has no published schema');
  });

  it('still accepts a version without a Feature name in the version field', () => {
    expect(extractFeatureMajor({version: '1.8.1'}, 'release_please')).toBe(1);
  });

  it('rejects a ref that is not a release tag of the Feature', async () => {
    await expect(
      resolveFeatureSchema(RELEASED_SOURCE, 'release_please', {ref: 'main'}),
    ).rejects.toThrow(
      'Feature release_please: ref main has no published schema',
    );
    await expect(
      resolveFeatureSchema(RELEASED_SOURCE, 'release_please', {ref: '3f2a8c1'}),
    ).rejects.toThrow(
      'Feature release_please: ref 3f2a8c1 has no published schema',
    );
  });

  it('rejects a release tag whose version was never published', async () => {
    await expect(
      resolveFeatureSchema(RELEASED_SOURCE, 'release_please', {
        ref: 'release_please-v9.9.9',
      }),
    ).rejects.toThrow(
      'Feature release_please: ref release_please-v9.9.9 has no published schema',
    );
  });

  it('reports a Feature the source lacks as unknown, ref or not', async () => {
    await expect(
      resolveFeatureSchema(RELEASED_SOURCE, 'nope', {ref: 'nope-v1'}),
    ).rejects.toThrow('Unknown Feature: nope');
  });

  it('rejects an invalid Feature name before reading the index', async () => {
    await expect(
      resolveFeatureSchema(RELEASED_SOURCE, '../x'),
    ).rejects.toThrow('Invalid Feature name: ../x');
  });

  it('picks up a new index version without a refresh', async () => {
    const beforeRelease = await resolveFeatureSchema(
      PREVIOUS_SOURCE,
      'release_please',
    );
    expect(beforeRelease.version).toBe('1.8.1');

    const afterRelease = await resolveFeatureSchema(
      RELEASED_SOURCE,
      'release_please',
    );

    expect(afterRelease.version).toBe('2.0.0');
  });
});

describe('validateFeatureArgs', () => {
  it('does not crash on a schema declaring an unregistered $schema draft', () => {
    const schema = {
      $schema: 'http://json-schema.org/draft-07/schema#',
      type: 'object',
      properties: {crontab: {type: 'string'}},
    };

    expect(() => validateFeatureArgs(schema, {crontab: '0 */6 * * *'})).not.toThrow();
    expect(validateFeatureArgs(schema, {crontab: '0 */6 * * *'})).toEqual({
      valid: true,
      errors: [],
    });
    expect(validateFeatureArgs(schema, {crontab: 1}).valid).toBe(false);
  });
});
