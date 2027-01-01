import { isIP } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { ipCharges, ipSubject, RateLimits } from './rate-limit';

// A lifetime other than the real 15 minutes, so a window typed as a number
// can't pass by matching it.
vi.mock('@/auth/login-code-lifetime', () => ({ LOGIN_CODE_MAX_AGE_MS: 10 * 60 * 1000 }));

describe('RateLimits', () => {
  it('gives both sign-in code buckets a window of one code lifetime', () => {
    expect(RateLimits.loginCodePerEmail.windowSeconds).toBe(600);
    expect(RateLimits.loginCodePerIp.windowSeconds).toBe(600);
  });
});

describe('ipSubject', () => {
  it('charges a known IP to itself', () => {
    expect(ipSubject('203.0.113.5')).toBe('203.0.113.5');
  });

  it('charges requests without a readable IP to a shared bucket no real IP can share', () => {
    expect(isIP(ipSubject(null))).toBe(0);
  });

  it('charges each IPv6 address by itself', () => {
    expect(ipSubject('2001:db8:1:2::1')).not.toBe(ipSubject('2001:db8:1:2::2'));
  });

  it('charges one IPv6 address the same however it is written', () => {
    const subject = ipSubject('2001:db8::1');
    expect(subject).toBe('2001:db8:0:0:0:0:0:1');
    expect(ipSubject('2001:0DB8:0000:0000:0000:0000:0000:0001')).toBe(subject);
    expect(ipSubject('2001:db8:0:0::1')).toBe(subject);
    expect(ipSubject('2001:db8::1%eth0')).toBe(subject);
    expect(ipSubject('::1')).toBe(ipSubject('0:0:0:0:0:0:0:1'));
  });

  it('charges an IPv4 address carried in IPv6 to the IPv4 address', () => {
    expect(ipSubject('::ffff:203.0.113.5')).toBe('203.0.113.5');
    expect(ipSubject('::ffff:cb00:7105')).toBe('203.0.113.5');
    expect(ipSubject('64:ff9b::203.0.113.5')).toBe('203.0.113.5');
  });

  it('reads an IPv6 address that ends in a dotted IPv4 part', () => {
    expect(ipSubject('2001:db8:1:2::203.0.113.5')).toBe('2001:db8:1:2:0:0:cb00:7105');
  });
});

describe('ipCharges', () => {
  const policy = { bucket: 'test.ip', max: 10, windowSeconds: 60 };

  it('charges an IPv4 address, or none, once', () => {
    expect(ipCharges(policy, '203.0.113.5')).toEqual([[policy, '203.0.113.5']]);
    expect(ipCharges(policy, '::ffff:203.0.113.5')).toEqual([[policy, '203.0.113.5']]);
    expect(ipCharges(policy, null)).toEqual([[policy, ipSubject(null)]]);
  });

  it('charges an IPv6 address, then its /64 with a larger limit under a bucket of its own', () => {
    const [address, network] = ipCharges(policy, '2001:db8:1:2:aaaa:bbbb:cccc:dddd');
    expect(address).toEqual([policy, '2001:db8:1:2:aaaa:bbbb:cccc:dddd']);
    expect(network?.[0].bucket).toBe('test.ip.net');
    expect(network?.[0].windowSeconds).toBe(60);
    expect(network?.[0].max).toBeGreaterThan(policy.max);
    expect(network?.[1]).toBe('2001:db8:1:2::/64');
  });

  it('charges every address in a /64 to the same network subject', () => {
    const networkOf = (ip: string) => ipCharges(policy, ip)[1]?.[1];
    expect(networkOf('2001:db8:1:2::1')).toBe(networkOf('2001:db8:1:2:ffff::9'));
    expect(networkOf('2001:db8:1:3::1')).not.toBe(networkOf('2001:db8:1:2::1'));
  });

  it('gives no network bucket the name of a limit of ours', () => {
    const buckets = new Set<string>(Object.values(RateLimits).map(({ bucket }) => bucket));
    for (const limit of Object.values(RateLimits)) {
      expect(buckets.has(ipCharges(limit, '2001:db8::1')[1]?.[0].bucket ?? '')).toBe(false);
    }
  });
});
