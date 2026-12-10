import { toMicroTime } from '../src/leader_election';

describe('toMicroTime', () => {
  it('pads milliseconds to the six-digit fraction Kubernetes MicroTime requires', () => {
    const value = toMicroTime(new Date('2026-12-10T12:03:40.219Z'));

    expect(value).toBe('2026-12-10T12:03:40.219000Z');
    expect(value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
  });
});
