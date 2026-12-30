import { ListWatch } from '@kubernetes/client-node';
import { KindInformer } from '../src/informer';
import { StatusCache } from '../src/cache';
import type { ServiceConfig } from '../src/config';

const config = {
  apiGroup: 'firestartr.dev',
  apiVersion: 'v1',
  namespace: 'firestartr',
  tombstoneTtlMs: 60000,
} as ServiceConfig;

function cr(name: string, rv: string, state = 'SYNCHRONIZED') {
  return {
    kind: 'FirestartrGithubGroup',
    metadata: {
      name,
      namespace: 'firestartr',
      resourceVersion: rv,
      annotations: { 'firestartr.dev/claim-ref': `Group/${name}` },
    },
    status: {
      conditions: [{ type: state, status: 'True' }],
    },
  };
}

class FakeWatch {
  calls: Array<{ queryParams: any }> = [];
  private done: ((err: any) => void) | null = null;
  private handler: ((phase: string, obj: any) => void) | null = null;
  aborted = 0;

  async watch(_path: string, queryParams: any, cb: any, done: any) {
    this.calls.push({ queryParams });
    this.handler = cb;
    this.done = done;
    return { abort: () => this.aborted++ };
  }
  emit(phase: string, obj: any) {
    this.handler!(phase, obj);
  }
  end(err: any = null) {
    return this.done!(err);
  }
}

function build(lists: any[]) {
  const fakeWatch = new FakeWatch();
  const listFn = jest.fn(async () => {
    const next = lists.length > 1 ? lists.shift() : lists[0];
    if (next instanceof Error) throw next;
    return next;
  });
  const kc: any = {
    makeApiClient: () => ({ listNamespacedCustomObject: listFn }),
  };
  const cache = new StatusCache();
  const factory = (_kc: any, path: string, fn: () => Promise<any>) =>
    new ListWatch(path, fakeWatch as any, fn as any, false) as any;
  const informer = new KindInformer(config, 'githubgroups', cache, factory, kc);
  return { informer, cache, fakeWatch, listFn };
}

const list = (items: any[], rv: string) => ({
  metadata: { resourceVersion: rv },
  items,
});

describe('KindInformer', () => {
  afterEach(() => jest.useRealTimers());

  it('fills the cache from the startup list before start() resolves', async () => {
    const { informer, cache } = build([
      list([cr('a', '1'), cr('b', '2')], '5'),
    ]);
    await informer.start();
    expect(cache.getSize().live).toBe(2);
    expect(cache.getByClaimRef('Group', 'a')[0].phase).toBe('SYNCHRONIZED');
    await informer.stop();
  });

  it('rejects start() when the first list fails', async () => {
    const { informer } = build([new Error('boom')]);
    await expect(informer.start()).rejects.toThrow('boom');
    await informer.stop();
  });

  it('resumes a timed-out watch from the last resourceVersion without relisting', async () => {
    const { informer, fakeWatch, listFn } = build([list([cr('a', '1')], '5')]);
    await informer.start();
    fakeWatch.emit('MODIFIED', cr('a', '7', 'PROVISIONING'));
    await fakeWatch.end(null);
    expect(listFn).toHaveBeenCalledTimes(1);
    expect(fakeWatch.calls).toHaveLength(2);
    expect(fakeWatch.calls[1].queryParams.resourceVersion).toBe('7');
    await informer.stop();
  });

  it('tombstones a CR deleted during a disconnect after the relist', async () => {
    const { informer, cache, fakeWatch, listFn } = build([
      list([cr('a', '1'), cr('b', '2')], '5'),
      list([cr('a', '1')], '9'),
    ]);
    await informer.start();
    expect(cache.getSize().live).toBe(2);
    // watch dies; the server answers 410 Gone on resume, forcing a relist
    await fakeWatch.end({ statusCode: 410 });
    expect(listFn).toHaveBeenCalledTimes(2);
    expect(cache.getSize()).toEqual({ live: 1, tombstones: 1 });
    expect(cache.getByClaimRef('Group', 'b')[0].phase).toBe('DELETED');
    await informer.stop();
  });

  it('restarts after a real error and not after stop()', async () => {
    jest.useFakeTimers();
    const { informer, fakeWatch } = build([list([cr('a', '1')], '5')]);
    await informer.start();
    await fakeWatch.end(new Error('connection reset'));
    expect(fakeWatch.calls).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(5000);
    expect(fakeWatch.calls).toHaveLength(2);

    await fakeWatch.end(new Error('again'));
    await informer.stop();
    await jest.advanceTimersByTimeAsync(10000);
    expect(fakeWatch.calls).toHaveLength(2);
  });
});
