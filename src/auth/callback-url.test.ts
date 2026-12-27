import { describe, expect, it } from 'vitest';
import { loginUrl, safeCallbackUrl } from './callback-url';

describe('safeCallbackUrl', () => {
  it('keeps same-site paths and rejects everything else', () => {
    expect(safeCallbackUrl('/oauth/consent/abc')).toBe('/oauth/consent/abc');
    expect(safeCallbackUrl(undefined)).toBe('/app');
    expect(safeCallbackUrl('https://evil.example')).toBe('/app');
    expect(safeCallbackUrl('//evil.example')).toBe('/app');
    expect(safeCallbackUrl('/\\evil.example')).toBe('/app');
  });

  it('keeps the query and fragment of a deep link', () => {
    expect(safeCallbackUrl('/app/signups/sig_abc?tab=responses')).toBe(
      '/app/signups/sig_abc?tab=responses',
    );
    expect(safeCallbackUrl('/app/signups/sig_abc?tab=responses#row-3')).toBe(
      '/app/signups/sig_abc?tab=responses#row-3',
    );
  });

  it('brings a link to a site’s example on New signup back through sign-in, its whole query kept', () => {
    // The middleware hands the page and its query to the sign-in redirect;
    // the sign-in page reads callbackUrl back, decoded, and goes there after.
    const page = '/app/signups/new?starter=bake-sale&from=%2Fbake-sale';
    const sent = new URL(loginUrl(page), 'https://example.test').searchParams.get('callbackUrl');
    expect(safeCallbackUrl(sent)).toBe(page);
  });

  it('rejects the characters a browser strips before parsing', () => {
    // The URL spec removes ASCII tab, LF and CR, so each of these reaches the
    // browser as the protocol-relative `//evil.example`. A leading-slash prefix
    // check does not see that; the parser does.
    expect(safeCallbackUrl('/\t/evil.example')).toBe('/app');
    expect(safeCallbackUrl('/\n/evil.example')).toBe('/app');
    expect(safeCallbackUrl('/\r/evil.example')).toBe('/app');
    expect(safeCallbackUrl('/\t\\evil.example')).toBe('/app');
    expect(safeCallbackUrl('/\\\t/evil.example')).toBe('/app');
  });

  it('rejects an absolute URL even on our own sentinel origin', () => {
    expect(safeCallbackUrl('https://callback.invalid/oauth/consent/abc')).toBe('/app');
  });

  it('rejects input the parse rewrites into a path starting with //', () => {
    // Each of these resolves on the sentinel origin, but dot-segment removal,
    // backslash folding or an authority naming the sentinel host leaves a
    // pathname of `//evil.example`, which the browser reads as another host.
    for (const raw of [
      '/.//evil.example',
      '/..//evil.example',
      '/app/..//evil.example',
      '/%2e//evil.example',
      '/%2E%2E//evil.example',
      '/./\\evil.example',
      '/.\\/evil.example',
      '/\t.//evil.example',
      '//callback.invalid//evil.example',
      '////callback.invalid//evil.example',
      '//CALLBACK.INVALID:443//evil.example',
      '/\t/callback.invalid//evil.example',
      '/\\callback.invalid\\/evil.example',
    ]) {
      expect(safeCallbackUrl(raw), JSON.stringify(raw)).toBe('/app');
    }
  });

  it('returns a path that stays on the site and is unchanged by a second pass', () => {
    const site = 'https://opensignup.example';
    for (const raw of [
      '/oauth/consent/abc',
      '/app/signups/sig_abc?tab=responses#row-3',
      '/app/../../etc/passwd',
      '/app/./signups//sig_abc',
      '/.//evil.example',
      '//callback.invalid//evil.example',
      '/\t/evil.example',
      '/app\\..\\..\\/evil.example',
    ]) {
      const out = safeCallbackUrl(raw);
      expect(new URL(out, site).origin, JSON.stringify(raw)).toBe(site);
      expect(safeCallbackUrl(out), JSON.stringify(raw)).toBe(out);
    }
  });

  it('resolves dot segments within the site', () => {
    expect(safeCallbackUrl('/app/../../etc/passwd')).toBe('/etc/passwd');
  });

  it('falls back when a repeated query key arrives as an array', () => {
    expect(safeCallbackUrl(['/app/signups', '/oauth/consent/abc'])).toBe('/app');
  });
});

describe('loginUrl', () => {
  it.each([
    ['a plain path', '/app/settings', '/login?callbackUrl=%2Fapp%2Fsettings'],
    [
      'a query and a fragment',
      '/app/signups/sig_1?tab=responses&sort=name#row-3',
      '/login?callbackUrl=%2Fapp%2Fsignups%2Fsig_1%3Ftab%3Dresponses%26sort%3Dname%23row-3',
    ],
    [
      'letters outside ASCII',
      '/app/signups?q=Smörgås',
      '/login?callbackUrl=%2Fapp%2Fsignups%3Fq%3DSm%C3%B6rg%C3%A5s',
    ],
    [
      // Decoded first, the & inside it would become one of the page's own.
      'a part encoded already',
      '/app/signups?q=tea%26cake',
      '/login?callbackUrl=%2Fapp%2Fsignups%3Fq%3Dtea%2526cake',
    ],
  ])('carries %s as one value', (_what, path, expected) => {
    expect(loginUrl(path)).toBe(expected);
  });

  it('carries the longest consent id whole', () => {
    const id = 'Ab3_x-9Z'.repeat(16);
    expect(id).toHaveLength(128);
    expect(loginUrl(`/oauth/consent/${id}`)).toBe(`/login?callbackUrl=%2Foauth%2Fconsent%2F${id}`);
  });
});
