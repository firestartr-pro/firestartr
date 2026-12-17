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

    it('uses status code (not message) when both are present', () => {
      // 404 with a "timeout" message — gone because status says 404
      expect(classifyError({ status: 404, message: 'ETIMEDOUT' })).toBe('gone');
    });

    it('skips a non-HTTP numeric code and uses the following status', () => {
      expect(classifyError({ code: 20, status: 404 })).toBe('gone');
    });
  });

  describe('transient', () => {
    it.each([408, 429, 500, 502, 503, 504, 599])(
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
      'http request failed',
      'ECONNRESET',
      'ETIMEDOUT',
      'ENOTFOUND',
      'EAI_AGAIN',
      'socket hang up',
      'network error occurred',
      'operation timeout',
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

    it('classifies ECONNREFUSED by code as transient', () => {
      const err = Object.assign(new Error('connect failed'), {
        code: 'ECONNREFUSED',
      });
      expect(classifyError(err)).toBe('transient');
    });

    it('classifies ECONNREFUSED in the message as transient', () => {
      expect(
        classifyError(new Error('connect ECONNREFUSED 127.0.0.1:6443')),
      ).toBe('transient');
    });

    it('classifies fetch failed with an ECONNREFUSED cause as transient', () => {
      const err = Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:6443'), {
          code: 'ECONNREFUSED',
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

    it('classifies a native DOMException AbortError as transient', () => {
      const err = new DOMException('This operation was aborted', 'AbortError');
      expect(classifyError(err)).toBe('transient');
    });

    it('classifies a native DOMException TimeoutError as transient', () => {
      const err = new DOMException(
        'The operation was aborted due to timeout',
        'TimeoutError',
      );
      expect(classifyError(err)).toBe('transient');
    });

    it('falls back to message when status is undefined', () => {
      expect(classifyError({ message: 'ECONNRESET reading stream' })).toBe(
        'transient',
      );
    });
  });

  describe('fatal', () => {
    it.each([400, 403, 409, 422, 423])(
      'classifies status %d as fatal',
      (status) => {
        expect(
          classifyError({ statusCode: status, message: 'bad request' }),
        ).toBe('fatal');
      },
    );

    it('classifies a plain unknown error as fatal', () => {
      expect(classifyError(new Error('something broke'))).toBe('fatal');
    });

    it('classifies a string primitive as fatal', () => {
      expect(classifyError('some string error')).toBe('fatal');
    });

    it('classifies null as fatal', () => {
      expect(classifyError(null)).toBe('fatal');
    });

    it('classifies an object with no status and no matching message as fatal', () => {
      expect(classifyError({ message: 'permission denied' })).toBe('fatal');
    });
  });
});
