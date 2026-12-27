import { isIP } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { addressSubject, ipSubject, RateLimits } from './rate-limit';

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

  it('charges every address in an IPv6 /64 to the same subject', () => {
    expect(ipSubject('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64');
    expect(ipSubject('2001:db8:1:2::1')).toBe('2001:db8:1:2::/64');
  });

  it('charges different IPv6 /64s to different subjects', () => {
    expect(ipSubject('2001:db8:1:3::1')).not.toBe(ipSubject('2001:db8:1:2::1'));
    expect(ipSubject('2001:db8::1')).toBe('2001:db8:0:0::/64');
  });

  it('charges one IPv6 address the same however it is written', () => {
    const subject = ipSubject('2001:db8::1');
    expect(ipSubject('2001:0DB8:0000:0000:0000:0000:0000:0001')).toBe(subject);
    expect(ipSubject('2001:db8:0:0::1')).toBe(subject);
    expect(ipSubject('2001:db8::1%eth0')).toBe(subject);
    expect(ipSubject('::1')).toBe(ipSubject('0:0:0:0:0:0:0:1'));
  });

  it('charges an IPv4 address written as IPv6 to the IPv4 address', () => {
    expect(ipSubject('::ffff:203.0.113.5')).toBe('203.0.113.5');
    expect(ipSubject('::ffff:cb00:7105')).toBe('203.0.113.5');
  });

  it('charges an IPv4 address reached through NAT64 to the IPv4 address', () => {
    expect(ipSubject('64:ff9b::203.0.113.5')).toBe('203.0.113.5');
    expect(ipSubject('64:ff9b::cb00:7105')).toBe('203.0.113.5');
  });

  it('reads an IPv6 address that ends in a dotted IPv4 part', () => {
    expect(ipSubject('2001:db8:1:2::203.0.113.5')).toBe('2001:db8:1:2::/64');
  });

  it('never charges an IPv6 network to the shared bucket', () => {
    expect(ipSubject('::')).not.toBe(ipSubject(null));
  });
});

describe('addressSubject', () => {
  it('charges each IPv6 address by itself, written one way', () => {
    expect(addressSubject('2001:db8:1:2::1')).not.toBe(addressSubject('2001:db8:1:2::2'));
    expect(addressSubject('2001:0DB8:0:0::1')).toBe('2001:db8:0:0:0:0:0:1');
    expect(addressSubject('2001:db8::1%eth0')).toBe(addressSubject('2001:db8::1'));
  });

  it('charges IPv4, and IPv4 carried in IPv6, to the IPv4 address', () => {
    expect(addressSubject('203.0.113.5')).toBe('203.0.113.5');
    expect(addressSubject('::ffff:203.0.113.5')).toBe('203.0.113.5');
    expect(addressSubject('64:ff9b::203.0.113.5')).toBe('203.0.113.5');
  });

  it('charges requests without a readable IP to the same shared bucket as ipSubject', () => {
    expect(addressSubject(null)).toBe(ipSubject(null));
  });
});
