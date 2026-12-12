import { describe, expect, it } from 'vitest';
import { LOGIN_CODE_MAX_AGE_MS, loginCodeExpiry, minutesUntil } from './login-code-lifetime';

describe('loginCodeExpiry', () => {
  const now = new Date('2026-10-20T12:00:00.000Z');

  it('returns the persisted expiry for a short-lived link', () => {
    expect(loginCodeExpiry(new Date(now.getTime() + 60_000), now)).toEqual(
      new Date(now.getTime() + 60_000),
    );
  });

  it('caps expiry at the per-email guess window', () => {
    expect(loginCodeExpiry(new Date(now.getTime() + 60 * 60_000), now)).toEqual(
      new Date(now.getTime() + LOGIN_CODE_MAX_AGE_MS),
    );
  });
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
