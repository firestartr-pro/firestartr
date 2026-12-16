import { classifyError } from '../../../src/errors/classify';

describe('classifyError', () => {
  it('classifies 401 as auth', () => {
    expect(classifyError({ statusCode: 401, message: 'unauthorized' })).toBe(
      'auth',
    );
  });

  describe('gone', () => {
    it.each([404, 410])('classifies status %d as gone', (status) => {
      expect(classifyError({ statusCode: status })).toBe('gone');
    });
  });

  describe('transient', () => {
    it.each([408, 429, 500, 503])(
      'classifies status %d as transient',
      (status) => {
        expect(classifyError({ statusCode: status })).toBe('transient');
      },
    );

    it('classifies a GitHub secondary rate limit as transient', () => {
      expect(
        classifyError({
          status: 403,
          message:
            'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.',
        }),
      ).toBe('transient');
    });

    it.each([
      'ECONNRESET',
      'ETIMEDOUT',
      'ENOTFOUND',
      'socket hang up',
      'network error occurred',
    ])('classifies network error %s as transient', (message) => {
      expect(classifyError(new Error(message))).toBe('transient');
    });

    it.each(['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND'])(
      'classifies a string errno code %s as transient',
      (code) => {
        const err = Object.assign(new Error('read failure'), { code });
        expect(classifyError(err)).toBe('transient');
      },
    );

    it('classifies fetch failed with a network cause as transient', () => {
      const err = Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(new Error('read ECONNRESET'), {
          code: 'ECONNRESET',
        }),
      });
      expect(classifyError(err)).toBe('transient');
    });

    it('classifies AbortError as transient', () => {
      const err = Object.assign(new Error('The operation was aborted'), {
        name: 'AbortError',
      });
      expect(classifyError(err)).toBe('transient');
    });
  });

  describe('fatal', () => {
    it.each([400, 403, 422])('classifies status %d as fatal', (status) => {
      expect(
        classifyError({ statusCode: status, message: 'bad request' }),
      ).toBe('fatal');
    });

    it('classifies a plain unknown error as fatal', () => {
      expect(classifyError(new Error('something broke'))).toBe('fatal');
    });
  });
});
