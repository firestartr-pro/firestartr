import {
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { captureOutput } from '@oclif/test';

jest.mock('../src/github/index', () => ({
  createGitHubApi: jest.fn(),
}));

import { createGitHubApi } from '../src/github/index';
import Hydrate from '../src/commands/hydrate';
import { MemoryGitHubApi } from './fixtures/memoryGitHubApi';

const ROOT = process.cwd();
const ORIGINAL_ORG = process.env.FSCRT_ORG;

const MockCreateGitHubApi = createGitHubApi as unknown as jest.Mock;

const CLAIMS_MAP = {
  headers: { sha: 'map-sha' },
  claims: {
    'ComponentClaim-my-component': {
      filePath: 'components/my-component.yaml',
    },
    'TFWorkspaceClaim-my-tf': {
      filePath: 'tfworkspaces/my-tf.yaml',
    },
  },
};

function mockClient() {
  const api = new MemoryGitHubApi();
  api.autoCompleteDispatches = true;
  for (const owner of ['my-org', 'env-org']) {
    const ref = { owner, repo: 'claims' };
    api.setDefaultBranch(ref, 'main');
    api.setFile(
      ref,
      'claims-map.json',
      JSON.stringify(CLAIMS_MAP),
      'map-file-sha',
    );
  }
  MockCreateGitHubApi.mockReturnValue(api);
  return api;
}

beforeAll(() => {
  delete process.env.FSCRT_ORG;
});

afterEach(() => {
  MockCreateGitHubApi.mockClear();
  process.exitCode = 0;
  if (ORIGINAL_ORG === undefined) {
    delete process.env.FSCRT_ORG;
  } else {
    process.env.FSCRT_ORG = ORIGINAL_ORG;
  }
});

describe('fs-forge hydrate', () => {
  describe('dry run (without --commit)', () => {
    it('prints the GitHub hydration workflow and its inputs', async () => {
      const api = mockClient();
      const { stderr } = await captureOutput(async () => {
        await Hydrate.run(['component', 'my-component', '--org', 'my-org'], {
          root: ROOT,
        });
        return 0;
      });

      expect(stderr).toContain('Dry run');
      expect(stderr).toContain('hydrate-github-claim.yaml');
      expect(stderr).toContain('kind: ComponentClaim');
      expect(stderr).toContain('name: my-component');
      expect(stderr).toContain('correlationId:');
      expect(api.dispatched).toHaveLength(0);
    });

    it('prints the workflow and inputs of a kind without a kind input', async () => {
      const api = mockClient();
      const { stderr } = await captureOutput(async () => {
        await Hydrate.run(['tfworkspace', 'my-tf', '--org', 'my-org'], {
          root: ROOT,
        });
        return 0;
      });

      expect(stderr).toContain('hydrate-tfworkspace-claim.yaml');
      expect(stderr).not.toContain('kind: TFWorkspaceClaim');
      expect(stderr).toContain('name: my-tf');
      expect(api.dispatched).toHaveLength(0);
    });

    it('fails when claim does not exist', async () => {
      mockClient();
      const result = await captureOutput(() =>
        Hydrate.run(['component', 'nonexistent', '--org', 'my-org'], {
          root: ROOT,
        }),
      );

      expect(result.error?.message).toContain('Claim not found');
    });
  });

  describe('commit mode (with --commit)', () => {
    it('dispatches the GitHub hydration workflow with the claim kind and name', async () => {
      const api = mockClient();
      const { result, stderr, stdout } = await captureOutput(async () => {
        await Hydrate.run(
          ['component', 'my-component', '--org', 'my-org', '--commit'],
          { root: ROOT },
        );
        return 0;
      });

      expect(result).toBe(0);
      expect(api.dispatched[0]).toEqual({
        ref: { owner: 'my-org', repo: 'claims' },
        workflowId: 'hydrate-github-claim.yaml',
        gitRef: 'main',
        inputs: {
          kind: 'ComponentClaim',
          name: 'my-component',
          correlationId: expect.any(String),
        },
      });
      expect(stderr).toContain('Hydrating...');
      expect(api.calls).toContain(
        'listWorkflowRuns my-org/claims:hydrate-github-claim.yaml@main',
      );
      const payload = JSON.parse(stdout.trim()) as Record<string, unknown>;
      expect(payload).toMatchObject({
        status: 'ok',
        claimType: 'ComponentClaim',
        claimName: 'my-component',
      });
      expect(payload.runUrl).toEqual(expect.any(String));
    });

    it('dispatches a non-GitHub hydration workflow without a kind input', async () => {
      const api = mockClient();
      const { result } = await captureOutput(async () => {
        await Hydrate.run(
          ['tfworkspace', 'my-tf', '--org', 'my-org', '--commit'],
          { root: ROOT },
        );
        return 0;
      });

      expect(result).toBe(0);
      expect(api.dispatched[0]).toEqual({
        ref: { owner: 'my-org', repo: 'claims' },
        workflowId: 'hydrate-tfworkspace-claim.yaml',
        gitRef: 'main',
        inputs: {
          name: 'my-tf',
          correlationId: expect.any(String),
        },
      });
    });

    it('reports the dispatched run without waiting with --no-wait', async () => {
      const api = mockClient();
      const { result, stderr } = await captureOutput(async () => {
        await Hydrate.run(
          [
            'component',
            'my-component',
            '--org',
            'my-org',
            '--commit',
            '--no-wait',
          ],
          { root: ROOT },
        );
        return 0;
      });

      expect(result).toBe(0);
      expect(api.dispatched).toHaveLength(1);
      expect(stderr).toContain('Hydrate workflow dispatched (no-wait):');
      expect(stderr).not.toContain('Hydrat ');
      expect(api.calls).not.toContain(
        'listWorkflowRuns my-org/claims:hydrate-github-claim.yaml@main',
      );
    });

    it('fails when claim does not exist', async () => {
      mockClient();
      const result = await captureOutput(() =>
        Hydrate.run(
          ['component', 'nonexistent', '--org', 'my-org', '--commit'],
          { root: ROOT },
        ),
      );

      expect(result.error?.message).toContain('Claim not found');
    });
  });

  describe('kinds without a hydrate workflow', () => {
    it('fails with NO_HYDRATE_WORKFLOW', async () => {
      const api = mockClient();
      const result = await captureOutput(() =>
        Hydrate.run(['domain', 'my-domain', '--org', 'my-org', '--commit'], {
          root: ROOT,
        }),
      );

      expect(result.error?.message).toContain('hydrate');
      expect((result.error as { code?: string } | undefined)?.code).toBe(
        'NO_HYDRATE_WORKFLOW',
      );
      expect(api.dispatched).toHaveLength(0);
    });

    it('fails with NO_HYDRATE_WORKFLOW before touching the network', async () => {
      const result = await captureOutput(() =>
        Hydrate.run(['domain', 'my-domain'], { root: ROOT }),
      );

      expect((result.error as { code?: string } | undefined)?.code).toBe(
        'NO_HYDRATE_WORKFLOW',
      );
      expect(MockCreateGitHubApi).not.toHaveBeenCalled();
    });
  });

  describe('argument validation', () => {
    it('rejects an unsupported claim kind', async () => {
      const result = await captureOutput(() =>
        Hydrate.run(['foobar', 'my-svc', '--org', 'my-org'], { root: ROOT }),
      );

      expect(result.error).toBeDefined();
    });

    it('accepts the full *Claim spelling', async () => {
      mockClient();
      const result = await captureOutput(() =>
        Hydrate.run(
          ['ComponentClaim', 'my-component', '--org', 'my-org', '--commit'],
          { root: ROOT },
        ),
      );

      expect(result.error).toBeUndefined();
    });
  });
});
