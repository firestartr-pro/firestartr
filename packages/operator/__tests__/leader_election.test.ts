jest.mock('../src/logger', () => ({
  __esModule: true,
  default: {
    debug: jest.fn(),
    silly: jest.fn(),
    info: jest.fn(),
    error: jest.fn(),
  },
}));

const readNamespacedPod = jest.fn();
const readNamespacedLease = jest.fn();
const replaceNamespacedLease = jest.fn();
const createNamespacedLease = jest.fn();

jest.mock('../src/ctl', () => ({
  getConnection: jest.fn(async () => ({
    kc: {
      makeApiClient: () => ({
        readNamespacedPod,
        readNamespacedLease,
        replaceNamespacedLease,
        createNamespacedLease,
      }),
    },
  })),
}));

import { ObjectSerializer } from '@kubernetes/client-node/dist/gen/models/ObjectSerializer';
import { acquireLease } from '../src/leader_election';

// The API server parses Lease times as RFC3339 with exactly six fractional
// digits (metav1.MicroTime).
const MICRO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

describe('acquireLease', () => {
  const podUid = 'pod-uid';

  beforeEach(() => {
    jest.clearAllMocks();
    readNamespacedPod.mockResolvedValue({
      apiVersion: 'v1',
      kind: 'Pod',
      metadata: { name: 'operator-pod', uid: podUid },
    });
  });

  it('renews a lease it already owns with MicroTime timestamps', async () => {
    readNamespacedLease.mockResolvedValue({
      metadata: {
        name: 'firestartr-lease',
        ownerReferences: [{ uid: podUid }],
      },
      spec: { leaseDurationSeconds: 10 },
    });
    replaceNamespacedLease.mockResolvedValue({});
    const cb = jest.fn();

    await acquireLease('ns', cb);

    expect(cb).toHaveBeenCalledTimes(1);
    expect(replaceNamespacedLease).toHaveBeenCalledTimes(1);

    const { body } = replaceNamespacedLease.mock.calls[0][0];
    const wire = JSON.parse(
      JSON.stringify(ObjectSerializer.serialize(body.spec, 'V1LeaseSpec', '')),
    );

    expect(wire.acquireTime).toMatch(MICRO_TIME);
    expect(wire.renewTime).toMatch(MICRO_TIME);
  });
});
