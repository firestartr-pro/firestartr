import common from 'catalog_common';
import {
  pollUntil,
  retryAsync,
  shouldRetryPollError,
} from '../../../src/utils/async-control';

describe('async-control', () => {
  let nowMs = 0;

  beforeEach(() => {
    nowMs = 0;

    jest.spyOn(Date, 'now').mockImplementation(() => nowMs);
    jest.spyOn(common.generic, 'sleep').mockImplementation(async (delay) => {
      nowMs += delay;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('retries async work with backoff delays', async () => {
    const run = jest
      .fn()
      .mockRejectedValueOnce(new Error('first failure'))
      .mockRejectedValueOnce(new Error('second failure'))
      .mockResolvedValue('done');
    const onRetry = jest.fn();

    const result = await retryAsync(run, {
      attempts: 3,
      shouldRetry: () => true,
      getDelayMs: (_error, attempt) => attempt * 100,
      onRetry,
    });

    expect(result).toBe('done');
    expect(run).toHaveBeenCalledTimes(3);
    expect(onRetry).toHaveBeenNthCalledWith(1, expect.any(Error), 1, 100);
    expect(onRetry).toHaveBeenNthCalledWith(2, expect.any(Error), 2, 200);
    expect(common.generic.sleep).toHaveBeenNthCalledWith(1, 100);
    expect(common.generic.sleep).toHaveBeenNthCalledWith(2, 200);
  });

  it('polls until a retryable probe error is cleared', async () => {
    const probe = jest
      .fn()
      .mockRejectedValueOnce(new Error('temporary'))
      .mockResolvedValueOnce('ready');

    const result = await pollUntil(probe, {
      timeoutMs: 1000,
      intervalMs: 250,
      isDone: (value) => value === 'ready',
      shouldRetryError: (error) =>
        error instanceof Error && error.message === 'temporary',
    });

    expect(result).toBe('ready');
    expect(probe).toHaveBeenCalledTimes(2);
    expect(common.generic.sleep).toHaveBeenCalledWith(250);
  });

  it('retries transient probe errors by default and stops on fatal', async () => {
    const probe = jest
      .fn()
      .mockRejectedValueOnce({ statusCode: 429, message: 'rate limited' })
      .mockResolvedValueOnce('ready');

    const result = await pollUntil(probe, {
      timeoutMs: 1000,
      intervalMs: 250,
      isDone: (value) => value === 'ready',
    });

    expect(result).toBe('ready');
    expect(probe).toHaveBeenCalledTimes(2);

    const fatalProbe = jest
      .fn()
      .mockRejectedValue({ statusCode: 400, message: 'bad request' });

    await expect(
      pollUntil(fatalProbe, {
        timeoutMs: 1000,
        intervalMs: 250,
        isDone: (value) => value === 'ready',
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(fatalProbe).toHaveBeenCalledTimes(1);
  });

  it('uses the caller hooks to retry auth and decide gone semantics', () => {
    const onAuth = jest.fn();

    expect(shouldRetryPollError({ statusCode: 429 })).toBe(true);
    expect(shouldRetryPollError({ statusCode: 400 })).toBe(false);
    expect(shouldRetryPollError({ statusCode: 401 })).toBe(false);
    expect(shouldRetryPollError({ statusCode: 401 }, { onAuth })).toBe(true);
    expect(onAuth).toHaveBeenCalledTimes(1);
    expect(shouldRetryPollError({ statusCode: 404 })).toBe(false);
    expect(shouldRetryPollError({ statusCode: 404 }, { retryGone: true })).toBe(
      true,
    );
  });

  it('uses the last observed value in timeout errors', async () => {
    const probe = jest
      .fn()
      .mockResolvedValueOnce('pending-a')
      .mockResolvedValueOnce('pending-b');

    await expect(
      pollUntil(probe, {
        timeoutMs: 1000,
        intervalMs: 500,
        isDone: () => false,
        createTimeoutError: (lastValue) =>
          new Error(`timed out after last=${lastValue ?? 'none'}`),
      }),
    ).rejects.toThrow('timed out after last=pending-b');
  });
});
