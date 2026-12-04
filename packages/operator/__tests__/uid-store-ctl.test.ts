jest.mock('../src/logger', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    debug: jest.fn(),
    error: jest.fn(),
    silly: jest.fn(),
    warn: jest.fn(),
  },
}));

jest.mock('../src/connection', () => ({
  getConnection: jest.fn().mockResolvedValue({
    kc: {
      currentContext: 'default',
      contexts: [{ name: 'default', cluster: 'default' }],
      clusters: [{ name: 'default', server: 'https://k8s.test' }],
    },
    opts: { headers: {} },
  }),
}));

import { Store } from '../src/store';
import { upsertFinalizer, unsetFinalizer } from '../src/ctl';

const cr = (uid: string, finalizers: string[] = []) => ({
  kind: 'FirestartrGithubGroup',
  metadata: { name: 'g', namespace: 'default', uid, finalizers },
});

describe('Store.remove', () => {
  it('ignores a late delete event of an older CR with the same name', () => {
    const store = new Store('githubgroups');
    store.add(cr('uid-B'));

    store.remove(cr('uid-A'));

    expect(store.getItem(cr('uid-B'))).toBeDefined();
  });

  it('removes the entry when the UID matches', () => {
    const store = new Store('githubgroups');
    store.add(cr('uid-A'));

    store.remove(cr('uid-A'));

    expect(store.getItem(cr('uid-A'))).toBeUndefined();
  });
});

describe('finalizer writes on a recreated CR', () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    (global as any).fetch = fetchMock;
  });

  function current(uid: string, finalizers: string[]) {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ...cr(uid, finalizers),
        metadata: { ...cr(uid).metadata, finalizers, resourceVersion: '1' },
      }),
    });
  }

  it('does not remove the finalizer of the new CR', async () => {
    current('uid-B', ['firestartr.dev/finalizer']);

    await unsetFinalizer(
      'FirestartrGithubGroup',
      'default',
      cr('uid-A'),
      'firestartr.dev/finalizer',
    );

    expect(fetchMock).toHaveBeenCalledTimes(1); // only the GET, no PATCH
  });

  it('does not add a finalizer to the new CR', async () => {
    current('uid-B', []);

    await upsertFinalizer(
      'FirestartrGithubGroup',
      'default',
      cr('uid-A'),
      'firestartr.dev/finalizer',
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('removes the finalizer when the UID matches', async () => {
    current('uid-A', ['firestartr.dev/finalizer']);
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({}) });

    await unsetFinalizer(
      'FirestartrGithubGroup',
      'default',
      cr('uid-A'),
      'firestartr.dev/finalizer',
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].method).toBe('PATCH');
  });
});
