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
