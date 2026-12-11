jest.mock('../../src/cleanup/org-resources', () => ({
  __esModule: true,
  destroyOrgResources: jest.fn(),
}));

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import common from 'catalog_common';
import { getFirestartrAnnotation } from '../../src/claim-taxonomy';
import { GRACEFUL_DELETE_TIMEOUT_SECONDS } from '../../src/cleanup/constants';
import { destroyOrgResources } from '../../src/cleanup/org-resources';
import { ensureDefaultGroup } from '../../src/default-group';
import { WAIT_FOR_CR_TIMEOUT_SECONDS } from '../../src/test-constants';
import type { E2EApi } from '../../src/types';

const destroyOrgResourcesMock = destroyOrgResources as jest.MockedFunction<
  typeof destroyOrgResources
>;

const GROUP_NAME = 'org-script-render-apply-e2e-default-group';
const CLAIM_REF_ANNOTATION = getFirestartrAnnotation('claimRef');

type Mocks = {
  client: E2EApi;
  deleteCustomResourcesByAnnotation: jest.Mock;
  listCustomResourcesByAnnotation: jest.Mock;
  renderLocally: jest.Mock;
  applyCr: jest.Mock;
  waitForCr: jest.Mock;
  getGroupTfStateKey: jest.Mock;
  restartContext: jest.Mock;
  patchContextFile: jest.Mock;
  groupExists: jest.Mock;
};

function buildClient(
  crPath: string,
  overrides: {
    existingItems?: unknown[];
    groupExists?: boolean;
  } = {},
): Mocks {
  const deleteCustomResourcesByAnnotation = jest.fn().mockResolvedValue(0);
  const listCustomResourcesByAnnotation = jest
    .fn()
    .mockResolvedValue(overrides.existingItems ?? []);
  const renderLocally = jest.fn().mockResolvedValue({
    crPaths: [crPath],
    outputPath: '/tmp/rendered',
  });
  const applyCr = jest.fn().mockResolvedValue(undefined);
  const waitForCr = jest.fn().mockResolvedValue({});
  const getGroupTfStateKey = jest.fn().mockResolvedValue('fresh-tf-state-key');
  const restartContext = jest.fn().mockResolvedValue(undefined);
  const patchContextFile = jest.fn().mockResolvedValue(undefined);
  const groupExists = jest
    .fn()
    .mockResolvedValue(overrides.groupExists ?? true);

  const client = {
    getPrefix: () => 'org-script-render-apply',
    k8s: {
      deleteCustomResourcesByAnnotation,
      listCustomResourcesByAnnotation,
      applyCr,
      waitForCr,
      getGroupTfStateKey,
    },
    claims: {
      renderLocally,
      restartContext,
      patchContextFile,
    },
    gh: {
      groupExists,
    },
  } as unknown as E2EApi;

  return {
    client,
    deleteCustomResourcesByAnnotation,
    listCustomResourcesByAnnotation,
    renderLocally,
    applyCr,
    waitForCr,
    getGroupTfStateKey,
    restartContext,
    patchContextFile,
    groupExists,
  };
}

function provisionedGroup(tfStateKey = 'reused-tf-state-key') {
  return {
    apiVersion: 'firestartr.dev/v1',
    kind: 'FirestartrGithubGroup',
    metadata: { name: GROUP_NAME },
    spec: { firestartr: { tfStateKey } },
    status: { conditions: [{ type: 'PROVISIONED', status: 'True' }] },
  };
}

describe('ensureDefaultGroup', () => {
  let tempDir = '';
  let crPath = '';

  beforeAll(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'e2e-default-group-'));
    crPath = path.join(tempDir, 'default-group.yaml');
    await fs.writeFile(
      crPath,
      common.io.toYaml({
        apiVersion: 'firestartr.dev/v1',
        kind: 'FirestartrGithubGroup',
        metadata: { name: GROUP_NAME },
      }),
      'utf-8',
    );
  });

  afterAll(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    destroyOrgResourcesMock.mockResolvedValue(undefined);
  });

  it('reuses a provisioned default group instead of deleting and recreating it', async () => {
    const mocks = buildClient(crPath, {
      existingItems: [provisionedGroup('existing-tf-state-key')],
    });

    const defaultGroup = await ensureDefaultGroup(mocks.client);

    expect(mocks.deleteCustomResourcesByAnnotation).not.toHaveBeenCalled();
    expect(destroyOrgResources).not.toHaveBeenCalled();
    expect(mocks.renderLocally).not.toHaveBeenCalled();
    expect(mocks.applyCr).not.toHaveBeenCalled();
    expect(mocks.waitForCr).not.toHaveBeenCalled();
    expect(mocks.restartContext).toHaveBeenCalledTimes(1);
    expect(mocks.patchContextFile).toHaveBeenCalledWith(
      'firestartr',
      expect.arrayContaining([
        {
          op: 'add',
          path: '/providers/github/tfStateKey',
          value: 'existing-tf-state-key',
        },
      ]),
    );
    expect(defaultGroup).toEqual({
      name: GROUP_NAME,
      ref: `group:${GROUP_NAME}`,
      tfStateKey: 'existing-tf-state-key',
    });
  });

  it('cleans stale cluster and remote org resources before creating the default group', async () => {
    const mocks = buildClient(crPath);

    const defaultGroup = await ensureDefaultGroup(mocks.client);

    expect(mocks.listCustomResourcesByAnnotation).toHaveBeenCalledWith({
      kind: 'FirestartrGithubGroup',
      apiVersion: 'firestartr.dev/v1',
      annotationKey: CLAIM_REF_ANNOTATION,
      annotationValues: [`GroupClaim/${GROUP_NAME}`],
    });
    expect(mocks.deleteCustomResourcesByAnnotation).toHaveBeenCalledWith({
      kind: 'FirestartrGithubGroup',
      apiVersion: 'firestartr.dev/v1',
      annotationKey: CLAIM_REF_ANNOTATION,
      annotationValues: [`GroupClaim/${GROUP_NAME}`],
      timeout: GRACEFUL_DELETE_TIMEOUT_SECONDS,
      forceFinalizers: false,
    });
    expect(destroyOrgResources).toHaveBeenCalledWith(mocks.client, [
      GROUP_NAME,
    ]);
    expect(
      mocks.deleteCustomResourcesByAnnotation.mock.invocationCallOrder[0],
    ).toBeLessThan(destroyOrgResourcesMock.mock.invocationCallOrder[0]);
    expect(destroyOrgResourcesMock.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.renderLocally.mock.invocationCallOrder[0],
    );
    expect(mocks.applyCr).toHaveBeenCalledWith(crPath);
    expect(mocks.waitForCr).toHaveBeenCalledWith(
      crPath,
      WAIT_FOR_CR_TIMEOUT_SECONDS,
    );
    expect(defaultGroup).toEqual({
      name: GROUP_NAME,
      ref: `group:${GROUP_NAME}`,
      tfStateKey: 'fresh-tf-state-key',
    });
  });

  it('recreates the default group when the existing CR is not provisioned', async () => {
    const mocks = buildClient(crPath, {
      existingItems: [
        {
          ...provisionedGroup(),
          status: { conditions: [{ type: 'PROVISIONED', status: 'False' }] },
        },
      ],
    });

    await ensureDefaultGroup(mocks.client);

    expect(mocks.deleteCustomResourcesByAnnotation).toHaveBeenCalledTimes(1);
    expect(mocks.renderLocally).toHaveBeenCalledTimes(1);
    expect(mocks.applyCr).toHaveBeenCalledWith(crPath);
  });

  it('recreates the default group when the GitHub team is gone', async () => {
    const mocks = buildClient(crPath, {
      existingItems: [provisionedGroup()],
      groupExists: false,
    });

    await ensureDefaultGroup(mocks.client);

    expect(mocks.deleteCustomResourcesByAnnotation).toHaveBeenCalledTimes(1);
    expect(mocks.renderLocally).toHaveBeenCalledTimes(1);
  });

  it('falls back to forcing the finalizers when the graceful deletion fails', async () => {
    const mocks = buildClient(crPath);
    mocks.deleteCustomResourcesByAnnotation
      .mockRejectedValueOnce(new Error('timed out waiting for deletion'))
      .mockResolvedValueOnce(1);

    await ensureDefaultGroup(mocks.client);

    expect(mocks.deleteCustomResourcesByAnnotation).toHaveBeenCalledTimes(2);
    expect(mocks.deleteCustomResourcesByAnnotation).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        forceFinalizers: true,
        timeout: WAIT_FOR_CR_TIMEOUT_SECONDS,
      }),
    );
    expect(mocks.renderLocally).toHaveBeenCalledTimes(1);
  });
});
