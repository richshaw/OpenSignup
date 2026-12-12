import { describe, expect, it } from 'vitest';
import { NEW_SIGNUP_PATH } from '@/lib/organizer-paths';
import { consentPath } from '@/oauth/config';
import { magicLinkDestination, signInDestination } from './sign-in-destination';

describe('signInDestination', () => {
  it('is new_signup for the New signup page, whatever its query or fragment', () => {
    for (const callback of [
      NEW_SIGNUP_PATH,
      `${NEW_SIGNUP_PATH}?manual=1`,
      `${NEW_SIGNUP_PATH}?title=Bake%20sale&description=x`,
      `${NEW_SIGNUP_PATH}#top`,
      `${NEW_SIGNUP_PATH}?`,
    ]) {
      expect(signInDestination(callback), callback).toBe('new_signup');
    }
  });

  it('is connect for an OAuth consent page', () => {
    expect(signInDestination(consentPath('abc_DEF-123'))).toBe('connect');
    expect(signInDestination(`${consentPath('abc')}?x=1`)).toBe('connect');
  });

  it('is other for every other page, and for none', () => {
    for (const callback of [
      undefined,
      null,
      '',
      '/app',
      '/app/signups',
      '/app/signups/sig_abc/build',
      '/app/settings/connected-apps',
      '/login',
      '/oauth/consent',
      '/oauth/consent/',
      '/api/oauth/authorize?client_id=x',
    ]) {
      expect(signInDestination(callback), String(callback)).toBe('other');
    }
  });

  it('is other for a path that only starts or ends like one it knows', () => {
    for (const callback of [
      '/app/signups/newx',
      '/app/signups/new/',
      '/app/signups/new/sig_abc',
      '/app/signups/news',
      '/app/signups/NEW',
      '/xapp/signups/new',
      '/app/signups/sig_new',
      `${consentPath('abc')}/decision`,
      `${consentPath('abc')}x/../`,
      '/oauth/consent/a.b',
      `/oauth/consent/${'a'.repeat(129)}`,
    ]) {
      expect(signInDestination(callback), callback).toBe('other');
    }
  });

  it('reads only the path the sign-in page would go to', () => {
    // Off the site: safeCallbackUrl falls back to the dashboard.
    for (const callback of [
      '//evil.example/app/signups/new',
      'https://evil.example/app/signups/new',
      '/\t/evil.example/app/signups/new',
      '/.//evil.example/app/signups/new',
      'app/signups/new',
      '%2Fapp%2Fsignups%2Fnew',
    ]) {
      expect(signInDestination(callback), JSON.stringify(callback)).toBe('other');
    }
    // A repeated query key reaches the page as an array, which it doesn't follow.
    expect(signInDestination(['/app/signups/new', '/app/signups/new'])).toBe('other');
  });

  it('never takes its wording from the query or fragment', () => {
    for (const callback of [
      '/app?next=/app/signups/new',
      '/app?callbackUrl=%2Fapp%2Fsignups%2Fnew',
      '/app#/app/signups/new',
      `/app?${consentPath('abc')}`,
      `/app/settings#${consentPath('abc')}`,
    ]) {
      expect(signInDestination(callback), callback).toBe('other');
    }
    expect(signInDestination(`/app/signups/new?next=${consentPath('abc')}`)).toBe('new_signup');
  });

  it('compares an encoded path as written, so it keeps the page as it was', () => {
    for (const callback of [
      '/app/signups/%6Eew',
      '/app/signups%2Fnew',
      '/app/signups/new%3Fmanual=1',
      '/app/signups/new%23top',
      '/oauth/consent/abc%2Fdecision',
    ]) {
      expect(signInDestination(callback), callback).toBe('other');
    }
  });

  it('reads the path the parser resolves, as the browser will go there', () => {
    expect(signInDestination('/app/signups/sig_abc/../new')).toBe('new_signup');
    expect(signInDestination('/app/./signups/new')).toBe('new_signup');
    expect(signInDestination('/app/signups/%2e%2e/signups/new')).toBe('new_signup');
    expect(signInDestination(`/app/..${consentPath('abc')}`)).toBe('connect');
  });
});

describe('magicLinkDestination', () => {
  /** A link shaped as Auth.js builds it, with its callback made absolute. */
  const link = (callbackUrl: string | null) => {
    const params = new URLSearchParams({ token: 'not-a-real-token', email: 'pat@example.com' });
    if (callbackUrl !== null) params.set('callbackUrl', callbackUrl);
    return `http://localhost:3000/api/auth/callback/nodemailer?${params}`;
  };

  it('reads where the link sends someone once it signs them in', () => {
    expect(magicLinkDestination(link('http://localhost:3000/app/signups/new?manual=1'))).toBe(
      'new_signup',
    );
    expect(magicLinkDestination(link(`http://localhost:3000${consentPath('abc')}`))).toBe(
      'connect',
    );
    expect(magicLinkDestination(link('http://localhost:3000/app/settings'))).toBe('other');
    // On a host other than AUTH_URL's, as a request behind a proxy makes it.
    expect(magicLinkDestination(link('https://internal.example/app/signups/new'))).toBe(
      'new_signup',
    );
    // A relative callback, which Auth.js doesn't write, reads the same.
    expect(magicLinkDestination(link('/app/signups/new'))).toBe('new_signup');
  });

  it('is other for a link it can’t read', () => {
    expect(magicLinkDestination(link(null))).toBe('other');
    expect(magicLinkDestination('not a url')).toBe('other');
    expect(magicLinkDestination(link('http://[bad'))).toBe('other');
    expect(magicLinkDestination(link('http://localhost:3000//evil.example/app/signups/new'))).toBe(
      'other',
    );
  });
});
