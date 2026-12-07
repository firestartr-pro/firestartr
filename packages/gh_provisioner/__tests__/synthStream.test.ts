import path from 'path';

jest.mock('../src', () => {
  const actual = jest.requireActual('../src');

  return { __esModule: true, ...actual, initSystem: jest.fn() };
});

jest.mock('../src/tp_bridge', () => ({
  __esModule: true,
  buildContext: jest.fn(),
  runOnTerraform: jest.fn(
    async (_entity: any, command: string) => `${command} output`,
  ),
}));

import { initSystem, initSystemFS } from '../src';
import { Entity } from '../src/entities';
import { runGhProvisioner } from '..';

const mockInitSystem = initSystem as jest.Mock;

type Stream = { fnData: jest.Mock; fnEnd: jest.Mock; fnOnError: jest.Mock };

function stream(): Stream {
  return { fnData: jest.fn(), fnEnd: jest.fn(), fnOnError: jest.fn() };
}

async function entityFor(fixture: string): Promise<Entity> {
  return (await initSystemFS(
    path.join(__dirname, 'fixtures', fixture, 'cr.yaml'),
    path.join(__dirname, 'fixtures', fixture, 'deps.yaml'),
  )) as Entity;
}

describe('synth check run', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  // The synth check run stays in_progress forever when nothing ends its stream.
  // These are the kinds reported in #337, plus Group as the kind that already
  // closed its own stream before the shared flow did.
  const kinds: Array<{ fixture: string; kind: string; opts: any }> = [
    { fixture: 'group', kind: 'FirestartrGithubGroup', opts: { create: true } },
    {
      fixture: 'ghmembership',
      kind: 'FirestartrGithubMembership',
      opts: { create: true },
    },
    {
      fixture: 'ghorgsettings',
      kind: 'FirestartrGithubOrganizationSettings',
      opts: { create: true },
    },
    {
      fixture: 'ghorgvarsection',
      kind: 'FirestartrGithubOrganizationVariableSection',
      opts: { plan: true },
    },
    {
      fixture: 'ghorgruleset',
      kind: 'FirestartrGithubOrgRuleset',
      opts: { create: true },
    },
    {
      fixture: 'ghorgwebhook',
      kind: 'FirestartrGithubOrgWebhook',
      opts: { create: true },
    },
  ];

  it.each(kinds)(
    'ends the stream once for $kind',
    async ({ fixture, kind, opts }) => {
      const entity = await entityFor(fixture);
      mockInitSystem.mockResolvedValueOnce(entity);

      if (kind === 'FirestartrGithubMembership') {
        jest.spyOn(entity, 'runWithGithubProvider').mockResolvedValue({
          id: 123,
          name: `${(entity.cr as any).spec.org}-all`,
        } as any);
      }

      const logStream = stream();

      await runGhProvisioner(
        {
          mainCr: { kind, metadata: { name: 'a', annotations: {} }, spec: {} },
          deps: {},
        },
        { ...opts, logStreamCallbacksGHProvisioner: logStream },
      );

      expect(logStream.fnOnError).not.toHaveBeenCalled();
      expect(logStream.fnEnd).toHaveBeenCalledTimes(1);
    },
  );
});
