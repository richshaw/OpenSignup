import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractClientIp,
  getCurrentRequestAcceptLanguage,
  getCurrentRequestIp,
} from './request-context';

function headers(init: Record<string, string>): Headers {
  return new Headers(init);
}

describe('extractClientIp', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('reads the last entry of x-forwarded-for, the one the proxy in front added', () => {
    expect(extractClientIp(headers({ 'x-forwarded-for': '198.51.100.1, 203.0.113.5' }))).toBe(
      '203.0.113.5',
    );
  });

  // A proxy adds the address it saw to the end of whatever list the client
  // sent, so every entry before the last is the client's own to choose.
  it('ignores the entries before it, which the client wrote', () => {
    const behindProxy = (sent: string) =>
      extractClientIp(headers({ 'x-forwarded-for': `${sent}, 203.0.113.5` }));
    expect(behindProxy('198.51.100.1')).toBe('203.0.113.5');
    expect(behindProxy('198.51.100.2, 198.51.100.3')).toBe('203.0.113.5');
  });

  it('reads a single entry, as with no proxy in front', () => {
    expect(extractClientIp(headers({ 'x-forwarded-for': '203.0.113.5' }))).toBe('203.0.113.5');
  });

  it('falls back to x-real-ip', () => {
    expect(extractClientIp(headers({ 'x-real-ip': '198.51.100.7' }))).toBe('198.51.100.7');
  });

  it('returns null for missing headers', () => {
    expect(extractClientIp(headers({}))).toBeNull();
  });

  it('returns null for invalid IP strings', () => {
    expect(extractClientIp(headers({ 'x-forwarded-for': 'not-an-ip' }))).toBeNull();
    expect(extractClientIp(headers({ 'x-forwarded-for': '203.0.113.5, not-an-ip' }))).toBeNull();
    expect(extractClientIp(headers({ 'x-real-ip': '999.999.999.999' }))).toBeNull();
  });

  it('accepts IPv6', () => {
    expect(extractClientIp(headers({ 'x-forwarded-for': '2001:db8::1' }))).toBe('2001:db8::1');
  });

  describe('with CLIENT_IP_HEADER set', () => {
    it('reads that header, and not x-forwarded-for', () => {
      vi.stubEnv('CLIENT_IP_HEADER', 'fly-client-ip');
      expect(
        extractClientIp(
          headers({ 'fly-client-ip': '203.0.113.5', 'x-forwarded-for': '198.51.100.1' }),
        ),
      ).toBe('203.0.113.5');
    });

    it('matches the header whatever its case', () => {
      vi.stubEnv('CLIENT_IP_HEADER', 'Fly-Client-IP');
      expect(extractClientIp(headers({ 'fly-client-ip': '203.0.113.5' }))).toBe('203.0.113.5');
    });

    it('returns null when that header holds no address', () => {
      vi.stubEnv('CLIENT_IP_HEADER', 'fly-client-ip');
      expect(
        extractClientIp(
          headers({ 'fly-client-ip': 'not-an-ip', 'x-forwarded-for': '198.51.100.1' }),
        ),
      ).toBeNull();
    });

    it('reads x-forwarded-for as without it when a request lacks that header', () => {
      vi.stubEnv('CLIENT_IP_HEADER', 'fly-client-ip');
      expect(extractClientIp(headers({ 'x-forwarded-for': '198.51.100.1, 203.0.113.5' }))).toBe(
        '203.0.113.5',
      );
    });

    it('is ignored when blank', () => {
      vi.stubEnv('CLIENT_IP_HEADER', ' ');
      expect(extractClientIp(headers({ 'x-forwarded-for': '203.0.113.5' }))).toBe('203.0.113.5');
    });

    it('fails loudly when it is not a header name', () => {
      vi.stubEnv('CLIENT_IP_HEADER', 'fly client ip');
      expect(() => extractClientIp(headers({}))).toThrow(/CLIENT_IP_HEADER/);
    });
  });
});

vi.mock('next/headers', () => ({
  headers: vi.fn(),
}));

describe('getCurrentRequestIp', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns the client IP from the live request headers', async () => {
    const { headers: mocked } = await import('next/headers');
    vi.mocked(mocked).mockResolvedValueOnce(
      new Headers({ 'x-forwarded-for': '203.0.113.5' }) as never,
    );
    expect(await getCurrentRequestIp()).toBe('203.0.113.5');
  });

  it('returns null when next/headers throws (outside any request scope)', async () => {
    const { headers: mocked } = await import('next/headers');
    vi.mocked(mocked).mockImplementationOnce(() => {
      throw new Error('called outside a request');
    });
    expect(await getCurrentRequestIp()).toBeNull();
  });

  it('throws, rather than returning null, on a CLIENT_IP_HEADER that is not a header name', async () => {
    vi.stubEnv('CLIENT_IP_HEADER', 'fly client ip');
    const { headers: mocked } = await import('next/headers');
    vi.mocked(mocked).mockResolvedValueOnce(new Headers() as never);
    await expect(getCurrentRequestIp()).rejects.toThrow(/CLIENT_IP_HEADER/);
  });
});

describe('getCurrentRequestAcceptLanguage', () => {
  it('returns the live request’s Accept-Language as sent', async () => {
    const { headers: mocked } = await import('next/headers');
    vi.mocked(mocked).mockResolvedValueOnce(
      new Headers({ 'accept-language': 'sv-SE,en;q=0.8' }) as never,
    );
    expect(await getCurrentRequestAcceptLanguage()).toBe('sv-SE,en;q=0.8');
  });

  it('returns null when the request has none', async () => {
    const { headers: mocked } = await import('next/headers');
    vi.mocked(mocked).mockResolvedValueOnce(new Headers() as never);
    expect(await getCurrentRequestAcceptLanguage()).toBeNull();
  });

  it('returns null when next/headers throws (outside any request scope)', async () => {
    const { headers: mocked } = await import('next/headers');
    vi.mocked(mocked).mockImplementationOnce(() => {
      throw new Error('called outside a request');
    });
    expect(await getCurrentRequestAcceptLanguage()).toBeNull();
  });
});
