import { describe, expect, it } from 'vitest';
import { LOGIN_CODE_MAX_AGE_MS, loginCodeExpiry, minutesUntil } from './login-code-lifetime';

describe('loginCodeExpiry', () => {
  const now = new Date('2026-03-08T09:30:00.000Z');
  const after = (ms: number) => new Date(now.getTime() + ms);

  it.each([60_000, LOGIN_CODE_MAX_AGE_MS - 1])(
    'ends the code with a link that has %i ms left',
    (left) => {
      expect(loginCodeExpiry(after(left), now)).toEqual(after(left));
    },
  );

  it.each([LOGIN_CODE_MAX_AGE_MS + 1, 24 * 60 * 60_000])(
    'ends the code at its own limit when the link has %i ms left',
    (left) => {
      expect(loginCodeExpiry(after(left), now)).toEqual(after(LOGIN_CODE_MAX_AGE_MS));
    },
  );
});

describe('minutesUntil', () => {
  const now = Date.parse('2026-10-20T12:00:00.000Z');
  const at = (ms: number) => new Date(now + ms);

  it('rounds to the nearest minute', () => {
    expect(minutesUntil(at(59 * 60_000 + 40_000), now)).toBe(60);
    expect(minutesUntil(at(59 * 60_000 + 20_000), now)).toBe(59);
  });

  it('never says less than one minute', () => {
    expect(minutesUntil(at(29_000), now)).toBe(1);
    expect(minutesUntil(at(0), now)).toBe(1);
    expect(minutesUntil(at(-60_000), now)).toBe(1);
  });

  it('gives a link and a code that expire together the same number', () => {
    // A 10-minute link 40 seconds after it was issued: the code expires with it.
    const issuedAt = new Date(now - 40_000);
    const linkExpiresAt = new Date(issuedAt.getTime() + 10 * 60_000);
    const codeExpiresAt = loginCodeExpiry(linkExpiresAt, issuedAt);
    expect(minutesUntil(codeExpiresAt, now)).toBe(minutesUntil(linkExpiresAt, now));
  });
});
