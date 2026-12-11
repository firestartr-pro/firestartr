jest.mock('../src/logger', () => ({
  __esModule: true,
  default: {
    debug: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    silly: jest.fn(),
    warn: jest.fn(),
  },
}));

jest.mock('../src/connection', () => ({
  __esModule: true,
  getConnection: jest.fn(),
}));

import {getConnection} from '../src/connection';
import {
  apiFetch,
  setApiRetrySleepForTesting,
  withK8sApi,
} from '../src/utils/api-call';
import {
  getCurrentConcurrentApiCalls,
  getMaxConcurrentApiCalls,
  getPendingApiCalls,
} from '../src/utils/api-read-limiter';
import {unsetFinalizer, upsertFinalizer} from '../src/ctl';

const FINALIZER = 'firestartr.dev/finalizer';

function response(status: number, body: any, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: `status ${status}`,
    headers: new Headers(headers),
    text: jest.fn(async () => JSON.stringify(body)),
    json: jest.fn(async () => body),
  };
}

// Shaped like undici's: a TypeError whose cause carries the code.
function fetchFailed(code: string) {
  return Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error(code), {code}),
  });
}

const connectTimeout = () => fetchFailed('UND_ERR_CONNECT_TIMEOUT');
const connectionReset = () => fetchFailed('ECONNRESET');

async function flushMicrotasks() {
  for (let i = 0; i < 50; i++) {
    await Promise.resolve();
  }
}

let sleeps: number[];

beforeEach(() => {
  jest.clearAllMocks();
  sleeps = [];
  setApiRetrySleepForTesting(async (ms: number) => {
    sleeps.push(ms);
  });
  (getConnection as jest.Mock).mockImplementation(async () => ({
    kc: {
      currentContext: 'default',
      contexts: [{name: 'default', cluster: 'default'}],
      clusters: [{name: 'default', server: 'https://k8s.test'}],
    },
    opts: {headers: {}},
  }));
  global.fetch = jest.fn();
});

describe('limiter covers writes', () => {
  it('keeps a burst of finalizer upserts within the limit', async () => {
    const max = getMaxConcurrentApiCalls();
    const pending: Array<() => void> = [];
    let inFlight = 0;
    let peak = 0;

    (global.fetch as jest.Mock).mockImplementation((_url, init) => {
      inFlight++;
      peak = Math.max(peak, inFlight);

      return new Promise((resolve) => {
        pending.push(() => {
          inFlight--;
          resolve(
            init.method === 'GET'
              ? response(200, {metadata: {finalizers: [], resourceVersion: '1'}})
              : response(200, {}),
          );
        });
      });
    });

    const total = max * 4;
    const calls = Array.from({length: total}, (_, i) =>
      upsertFinalizer('kinds', 'default', {metadata: {name: `cr-${i}`}}, FINALIZER),
    );

    await flushMicrotasks();

    expect(inFlight).toBe(max);
    expect(getCurrentConcurrentApiCalls()).toBe(max);
    expect(getPendingApiCalls()).toBe(total - max);

    while (pending.length > 0) {
      pending.shift()!();
      await flushMicrotasks();
    }

    await Promise.all(calls);

    expect(peak).toBe(max);
    expect(global.fetch).toHaveBeenCalledTimes(total * 2);
    expect(getCurrentConcurrentApiCalls()).toBe(0);
  });

  it('does not deadlock when unsetFinalizer reads the item inside a full limiter', async () => {
    const max = getMaxConcurrentApiCalls();
    let inFlight = 0;
    let peak = 0;

    (global.fetch as jest.Mock).mockImplementation(async (_url, init) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight--;

      return init.method === 'GET'
        ? response(200, {
            metadata: {name: 'cr', finalizers: [FINALIZER], resourceVersion: '1'},
          })
        : response(200, {});
    });

    // A string item makes unsetFinalizer call getItemByItemPath first.
    const calls = Array.from({length: max * 3}, (_, i) =>
      unsetFinalizer('kinds', 'default', `cr-${i}`, FINALIZER),
    );

    await expect(Promise.all(calls)).resolves.toHaveLength(max * 3);
    expect(peak).toBeLessThanOrEqual(max);
    expect(getCurrentConcurrentApiCalls()).toBe(0);
  });
});

describe('apiFetch retries', () => {
  const url = 'https://k8s.test/apis/firestartr.dev/v1/namespaces/default/kinds/cr';

  it('retries a connect timeout and returns the later response', async () => {
    (global.fetch as jest.Mock)
      .mockRejectedValueOnce(connectTimeout())
      .mockResolvedValueOnce(response(200, {ok: true}));

    const r = await apiFetch(url, {method: 'GET'});

    expect(r.status).toBe(200);
    await expect(r.json()).resolves.toEqual({ok: true});
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(sleeps).toHaveLength(1);
  });

  it('does not hold a slot while waiting to retry', async () => {
    let slotsDuringWait = -1;

    setApiRetrySleepForTesting(async () => {
      slotsDuringWait = getCurrentConcurrentApiCalls();
    });

    (global.fetch as jest.Mock)
      .mockRejectedValueOnce(connectTimeout())
      .mockResolvedValueOnce(response(200, {}));

    await apiFetch(url, {method: 'GET'});

    expect(slotsDuringWait).toBe(0);
  });

  it('honours retryAfterSeconds from a 429 Status body', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(
        response(429, {
          kind: 'Status',
          message: 'storage is (re)initializing',
          details: {retryAfterSeconds: 2},
          code: 429,
        }),
      )
      .mockResolvedValueOnce(response(200, {}));

    const r = await apiFetch(url, {method: 'GET'});

    expect(r.status).toBe(200);
    expect(sleeps).toEqual([2000]);
  });

  it('honours a Retry-After header on 503', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(response(503, {}, {'retry-after': '1'}))
      .mockResolvedValueOnce(response(200, {}));

    await apiFetch(url, {method: 'PUT', body: '{}'});

    expect(sleeps).toEqual([1000]);
  });

  it('honours a Retry-After HTTP date', async () => {
    const now = Date.parse('2026-12-11T12:00:00Z');
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(now);

    try {
      (global.fetch as jest.Mock)
        .mockResolvedValueOnce(
          response(503, {}, {'retry-after': new Date(now + 5000).toUTCString()}),
        )
        .mockResolvedValueOnce(response(200, {}));

      const r = await apiFetch(url, {method: 'GET'});

      expect(r.status).toBe(200);
      expect(sleeps).toEqual([5000]);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('returns a 429 at once when Retry-After is over the limit', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(
      response(429, {}, {'retry-after': '60'}),
    );

    const r = await apiFetch(url, {method: 'GET'});

    expect(r.status).toBe(429);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(sleeps).toHaveLength(0);
  });

  it('returns other error statuses without retrying', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(response(400, {}));

    const r = await apiFetch(url, {method: 'PATCH', body: '[]'});

    expect(r.status).toBe(400);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(sleeps).toHaveLength(0);
  });

  it('gives up after 4 attempts and returns the last 429', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(response(429, {}));

    const r = await apiFetch(url, {method: 'GET'});

    expect(r.status).toBe(429);
    expect(global.fetch).toHaveBeenCalledTimes(4);
  });

  it('gives up after 4 attempts and throws the last network error', async () => {
    (global.fetch as jest.Mock).mockRejectedValue(connectTimeout());

    await expect(apiFetch(url, {method: 'GET'})).rejects.toThrow('fetch failed');
    expect(global.fetch).toHaveBeenCalledTimes(4);
  });

  it('retries a POST only when the request never left', async () => {
    (global.fetch as jest.Mock)
      .mockRejectedValueOnce(connectTimeout())
      .mockResolvedValueOnce(response(201, {}));

    await expect(apiFetch(url, {method: 'POST', body: '{}'})).resolves.toMatchObject({
      status: 201,
    });

    (global.fetch as jest.Mock).mockReset();
    (global.fetch as jest.Mock).mockRejectedValueOnce(connectionReset());

    await expect(apiFetch(url, {method: 'POST', body: '{}'})).rejects.toThrow(
      'fetch failed',
    );
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('retries a connection reset on an idempotent request', async () => {
    (global.fetch as jest.Mock)
      .mockRejectedValueOnce(connectionReset())
      .mockResolvedValueOnce(response(200, {}));

    await apiFetch(url, {method: 'GET'});

    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
});

describe('withK8sApi retries', () => {
  it('retries a 429 ApiException using its Retry-After header', async () => {
    const call = jest
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error('HTTP-Code: 429'), {
          code: 429,
          headers: {'retry-after': '3'},
          body: '{}',
        }),
      )
      .mockResolvedValueOnce('done');

    await expect(withK8sApi('list kinds', call)).resolves.toBe('done');
    expect(call).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([3000]);
  });

  it('throws a 429 ApiException at once when retryAfterSeconds is over the limit', async () => {
    const throttled = Object.assign(new Error('HTTP-Code: 429'), {
      code: 429,
      headers: {},
      body: JSON.stringify({details: {retryAfterSeconds: 120}}),
    });
    const call = jest.fn().mockRejectedValue(throttled);

    await expect(withK8sApi('list kinds', call)).rejects.toBe(throttled);
    expect(call).toHaveBeenCalledTimes(1);
    expect(sleeps).toHaveLength(0);
  });

  it('does not retry a 404 ApiException', async () => {
    const notFound = Object.assign(new Error('HTTP-Code: 404'), {
      code: 404,
      headers: {},
      body: '{}',
    });
    const call = jest.fn().mockRejectedValue(notFound);

    await expect(withK8sApi('read secret', call)).rejects.toBe(notFound);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('does not retry a reset create', async () => {
    const call = jest.fn().mockRejectedValue(connectionReset());

    await expect(
      withK8sApi('create secret', call, {idempotent: false}),
    ).rejects.toThrow('fetch failed');
    expect(call).toHaveBeenCalledTimes(1);
  });
});
