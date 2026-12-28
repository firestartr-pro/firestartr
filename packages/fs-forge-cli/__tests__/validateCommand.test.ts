import { describe, expect, it } from '@jest/globals';
import { captureOutput } from '@oclif/test';
import { join } from 'path';

import Validate from '../src/commands/validate';

const ROOT = process.cwd();
const FIXTURES = join(ROOT, '__tests__', 'fixtures');

const KUBERNETES_FILE = join(FIXTURES, 'valid', 'platforms', 'kubernetes.yaml');
const TFWORKSPACES_FILE = join(
  FIXTURES,
  'valid',
  'platforms',
  'tfworkspaces.yml',
);
const GROUP_FILE = join(FIXTURES, 'valid', 'group.yaml');
const INVALID_PLATFORM_FILE = join(
  FIXTURES,
  'invalid',
  'platforms',
  'missing-envs.yaml',
);

async function validate(...files: string[]) {
  const { stdout, error } = await captureOutput(() =>
    Validate.run(
      files.flatMap((file) => ['-f', file]),
      ROOT,
    ),
  );
  return { results: JSON.parse(stdout), exitCode: error?.oclif?.exit ?? 0 };
}

describe('validate platform files', () => {
  it.each([KUBERNETES_FILE, TFWORKSPACES_FILE])(
    'accepts a valid platform file: %s',
    async (file) => {
      expect(await validate(file)).toEqual({
        results: [{ file, kind: 'platform', valid: true, errors: [] }],
        exitCode: 0,
      });
    },
  );

  it('reports every schema error of an invalid platform file', async () => {
    expect(await validate(INVALID_PLATFORM_FILE)).toEqual({
      results: [
        {
          file: INVALID_PLATFORM_FILE,
          kind: 'platform',
          valid: false,
          errors: [
            "/ must have required property 'envs'",
            '/ must NOT have additional properties (region)',
          ],
        },
      ],
      exitCode: 1,
    });
  });

  it.each([
    ['in another directory', join('invalid', 'no-kind.yaml')],
    [
      'below platforms/ but not directly under it',
      join('invalid', 'platforms', 'nested', 'kubernetes.yaml'),
    ],
    [
      'under platforms/ with another extension',
      join('invalid', 'platforms', 'kubernetes.txt'),
    ],
  ])('rejects a file without kind %s', async (_where, path) => {
    const file = join(FIXTURES, path);
    expect(await validate(file)).toEqual({
      results: [
        {
          file,
          kind: null,
          valid: false,
          errors: [
            'Claim is missing the required "kind" field. ' +
              'A platform file, which has no "kind", must be a .yaml or .yml file directly under a "platforms/" directory',
          ],
        },
      ],
      exitCode: 1,
    });
  });

  it('recognises a platform file named from inside platforms/', async () => {
    process.chdir(join(FIXTURES, 'valid', 'platforms'));
    try {
      const { results } = await validate('kubernetes.yaml');
      expect(results).toEqual([
        { file: 'kubernetes.yaml', kind: 'platform', valid: true, errors: [] },
      ]);
    } finally {
      process.chdir(ROOT);
    }
  });

  it('checks claims and platform files in one call, in order', async () => {
    const { results, exitCode } = await validate(
      GROUP_FILE,
      INVALID_PLATFORM_FILE,
      KUBERNETES_FILE,
    );
    expect(
      results.map(({ kind, valid }: { kind: string; valid: boolean }) => [
        kind,
        valid,
      ]),
    ).toEqual([
      ['GroupClaim', true],
      ['platform', false],
      ['platform', true],
    ]);
    expect(exitCode).toBe(1);
  });

  it('treats a file with a kind as a claim even under platforms/', async () => {
    const file = join(FIXTURES, 'valid', 'platforms', 'group-claim.yaml');
    expect(await validate(file)).toEqual({
      results: [{ file, kind: 'GroupClaim', valid: true, errors: [] }],
      exitCode: 0,
    });
  });

  it('suggests "type" for a platform file with an unknown kind', async () => {
    const file = join(
      FIXTURES,
      'invalid',
      'platforms',
      'kind-instead-of-type.yaml',
    );
    expect(await validate(file)).toEqual({
      results: [
        {
          file,
          kind: 'kubernetes',
          valid: false,
          errors: [
            'No schema found for claim kind: kubernetes. ' +
              'Platform files must not have a "kind" field; did you mean "type"?',
          ],
        },
      ],
      exitCode: 1,
    });
  });
});
