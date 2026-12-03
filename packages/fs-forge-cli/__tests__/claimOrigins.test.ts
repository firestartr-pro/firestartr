import { describe, expect, it } from '@jest/globals';

import { annotateClaimFields, claimFields } from '../src/utils/claimOrigins';

describe('claimFields', () => {
  it('labels a value the user passed as a flag', () => {
    const claim = {
      kind: 'GroupClaim',
      name: 'example',
      providers: {},
    };

    expect(claimFields({ claim, flagPaths: ['name'], defaultPaths: [] })).toEqual([
      { path: 'kind', value: 'GroupClaim', origin: 'derived' },
      { path: 'name', value: 'example', origin: 'flag' },
      { path: 'providers', value: {}, origin: 'derived' },
    ]);
  });

  it('labels a value filled from a schema default', () => {
    const claim = {
      providers: { github: { privacy: 'closed' } },
    };

    expect(
      claimFields({
        claim,
        flagPaths: [],
        defaultPaths: ['providers.github.privacy'],
      }),
    ).toEqual([
      {
        path: 'providers.github.privacy',
        value: 'closed',
        origin: 'schema-default',
      },
    ]);
  });

  it('labels a plain boolean default as a schema default', () => {
    const claim = {
      providers: { argocd: { chart: { oci: false } } },
    };

    expect(
      claimFields({
        claim,
        flagPaths: [],
        defaultPaths: ['providers.argocd.chart.oci'],
      }),
    ).toEqual([
      {
        path: 'providers.argocd.chart.oci',
        value: false,
        origin: 'schema-default',
      },
    ]);
  });

  it('labels a value the CLI added itself as derived', () => {
    const claim = { kind: 'GroupClaim' };

    expect(claimFields({ claim, flagPaths: [], defaultPaths: [] })).toEqual([
      { path: 'kind', value: 'GroupClaim', origin: 'derived' },
    ]);
  });

  it('labels a merged value the claim lacks as an org default', () => {
    const claim = { kind: 'GroupClaim', name: 'example' };
    const merged = {
      kind: 'GroupClaim',
      name: 'example',
      platformOwner: 'group:platform',
    };

    expect(claimFields({ claim, merged, flagPaths: ['name'], defaultPaths: [] })).toEqual([
      { path: 'kind', value: 'GroupClaim', origin: 'derived' },
      { path: 'name', value: 'example', origin: 'flag' },
      {
        path: 'platformOwner',
        value: 'group:platform',
        origin: 'org-default',
      },
    ]);
  });

  it('labels an org default nested under a value the claim already has', () => {
    const claim = { providers: { github: { name: 'example' } } };
    const merged = {
      providers: { github: { name: 'example', privacy: 'closed' } },
    };

    expect(claimFields({ claim, merged, flagPaths: [], defaultPaths: [] })).toEqual([
      {
        path: 'providers.github.name',
        value: 'example',
        origin: 'derived',
      },
      {
        path: 'providers.github.privacy',
        value: 'closed',
        origin: 'org-default',
      },
    ]);
  });

  it('lets a raw JSON flag own every leaf under its path', () => {
    const claim = { annotations: { team: 'platform', zed: 'last' } };

    expect(claimFields({ claim, flagPaths: ['annotations.json'], defaultPaths: [] })).toEqual([
      { path: 'annotations.team', value: 'platform', origin: 'flag' },
      { path: 'annotations.zed', value: 'last', origin: 'flag' },
    ]);
  });

  it('keeps a literal-dot key distinct from a nested key', () => {
    const claim = { providers: { terraform: { values: { 'a.b': 'user' } } } };
    const merged = {
      providers: { terraform: { values: { 'a.b': 'user', a: { b: 'org' } } } },
    };

    expect(
      claimFields({
        claim,
        merged,
        flagPaths: ['providers.terraform.values.json'],
        defaultPaths: [],
      }),
    ).toEqual([
      { path: 'providers.terraform.values.a.b', value: 'user', origin: 'flag' },
      {
        path: 'providers.terraform.values.a.b',
        value: 'org',
        origin: 'org-default',
      },
    ]);
  });

  it('labels an empty array the org defaults filled as an org default', () => {
    // applyClaimDefaults turns `[]` into a populated array: default elements are
    // `add` operations at `/arr/0`, which the applier keeps.
    const claim = {
      providers: { terraform: { context: { providers: { json: [] } } } },
    };
    const merged = {
      providers: { terraform: { context: { providers: { json: ['org:one'] } } } },
    };

    expect(
      claimFields({
        claim,
        merged,
        flagPaths: ['providers.terraform.context.providers.json'],
        defaultPaths: [],
      }),
    ).toEqual([
      {
        path: 'providers.terraform.context.providers.json',
        value: ['org:one'],
        origin: 'org-default',
      },
    ]);
  });

  it('keeps an empty array the org defaults left empty a flag', () => {
    const claim = { members: [] };
    const merged = { members: [] };

    expect(
      claimFields({ claim, merged, flagPaths: ['members'], defaultPaths: [] }),
    ).toEqual([{ path: 'members', value: [], origin: 'flag' }]);
  });

  it('treats an array as one field', () => {
    const claim = { members: ['user:user_a', 'user:user_b'] };

    expect(claimFields({ claim, flagPaths: ['members'], defaultPaths: [] })).toEqual([
      {
        path: 'members',
        value: ['user:user_a', 'user:user_b'],
        origin: 'flag',
      },
    ]);
  });
});

describe('annotateClaimFields', () => {
  it('labels every leaf line with its origin', () => {
    const claim = {
      kind: 'GroupClaim',
      name: 'example',
      providers: {},
    };

    expect(
      annotateClaimFields({ claim, flagPaths: ['name'], defaultPaths: [] }),
    ).toBe(
      [
        'kind: GroupClaim # derived',
        'name: example # flag',
        'providers: {} # derived',
        '',
      ].join('\n'),
    );
  });

  it('labels a leaf whose key contains a dot', () => {
    const claim = { annotations: { 'firestartr.dev/owner': 'team-a' } };

    expect(
      annotateClaimFields({ claim, flagPaths: ['annotations.json'], defaultPaths: [] }),
    ).toBe(
      [
        'annotations:',
        '  firestartr.dev/owner: team-a # flag',
        '',
      ].join('\n'),
    );
  });

  it('keeps a literal-dot key distinct from a nested key', () => {
    const claim = { providers: { terraform: { values: { 'a.b': 'user' } } } };
    const merged = {
      providers: { terraform: { values: { 'a.b': 'user', a: { b: 'org' } } } },
    };

    expect(
      annotateClaimFields({
        claim,
        merged,
        flagPaths: ['providers.terraform.values.json'],
        defaultPaths: [],
      }),
    ).toBe(
      [
        'providers:',
        '  terraform:',
        '    values:',
        '      a.b: user # flag',
        '      a:',
        '        b: org # org-default',
        '',
      ].join('\n'),
    );
  });

  it('labels an array the org defaults filled on its key line', () => {
    const claim = {
      providers: { terraform: { context: { providers: { json: [] } } } },
    };
    const merged = {
      providers: { terraform: { context: { providers: { json: ['org:one'] } } } },
    };

    expect(
      annotateClaimFields({
        claim,
        merged,
        flagPaths: ['providers.terraform.context.providers.json'],
        defaultPaths: [],
      }),
    ).toBe(
      [
        'providers:',
        '  terraform:',
        '    context:',
        '      providers:',
        '        json: # org-default',
        '          - org:one',
        '',
      ].join('\n'),
    );
  });

  it('labels an array field on its key line', () => {
    const claim = { members: ['user:user_a'] };

    expect(
      annotateClaimFields({ claim, flagPaths: ['members'], defaultPaths: [] }),
    ).toBe(['members: # flag', '  - user:user_a', ''].join('\n'));
  });
});
