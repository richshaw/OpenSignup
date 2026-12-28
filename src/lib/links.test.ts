import { beforeEach, describe, expect, it, vi } from 'vitest';

let appUrl = 'https://signup.example.org';
vi.mock('./env', () => ({ getEnv: () => ({ NEXT_PUBLIC_APP_URL: appUrl }) }));

const {
  commitmentEditPath,
  commitmentLinks,
  publicSignupUrl,
  readUnsubscribeStatus,
  REMINDER_OPTOUT_API_PATH,
  reminderUnsubscribePostUrl,
  signupEmbedUrl,
  signupPrintUrl,
  unsubscribePath,
} = await import('./links');

describe('absolute links', () => {
  beforeEach(() => {
    appUrl = 'https://signup.example.org';
  });

  it('joins the path onto the configured origin', () => {
    expect(publicSignupUrl('bake-sale')).toBe('https://signup.example.org/s/bake-sale');
  });

  it("gives a signup's embed address", () => {
    expect(signupEmbedUrl('bake-sale')).toBe('https://signup.example.org/s/bake-sale/embed');
  });

  it("gives a signup's sheet to print", () => {
    expect(signupPrintUrl('bake-sale')).toBe('https://signup.example.org/s/bake-sale/print');
  });

  it('does not double the slash when the origin ends in one', () => {
    appUrl = 'https://signup.example.org/';
    expect(reminderUnsubscribePostUrl('par_1', 'tok')).toBe(
      'https://signup.example.org/api/public/reminder-optout?p=par_1&token=tok',
    );
  });
});

describe('commitmentLinks', () => {
  beforeEach(() => {
    appUrl = 'https://signup.example.org';
  });

  it('builds the edit page URL and the edit, self and cancel links', () => {
    expect(commitmentLinks('bake-sale', 'com_1', 'tok')).toEqual({
      editUrl: 'https://signup.example.org/s/bake-sale/c/com_1?token=tok',
      links: {
        edit: { href: 'https://signup.example.org/s/bake-sale/c/com_1?token=tok', method: 'GET' },
        self: { href: '/api/commitments/com_1?token=tok', method: 'GET' },
        cancel: { href: '/api/commitments/com_1?token=tok', method: 'DELETE' },
      },
    });
  });
});

describe('commitmentEditPath', () => {
  it('builds the edit page path relative to the site', () => {
    expect(commitmentEditPath('bake-sale', 'com_1', 'tok')).toBe('/s/bake-sale/c/com_1?token=tok');
  });

  it('encodes the id and token', () => {
    expect(commitmentEditPath('bake-sale', 'com/1', 'a+b/c=')).toBe(
      '/s/bake-sale/c/com%2F1?token=a%2Bb%2Fc%3D',
    );
  });
});

describe('reminder opt-out links', () => {
  beforeEach(() => {
    appUrl = 'https://signup.example.org';
  });

  it('builds the confirm page path', () => {
    expect(unsubscribePath('bake-sale', 'par_1', 'tok')).toBe(
      '/s/bake-sale/unsubscribe?p=par_1&token=tok',
    );
  });

  it('appends a status after the credentials', () => {
    expect(unsubscribePath('bake-sale', 'par_1', 'tok', 'done=off')).toBe(
      '/s/bake-sale/unsubscribe?p=par_1&token=tok&done=off',
    );
    expect(unsubscribePath('bake-sale', 'par_1', 'tok', 'error=off')).toBe(
      '/s/bake-sale/unsubscribe?p=par_1&token=tok&error=off',
    );
  });

  it('reads back as the id, the token and the status, whatever the first two hold', () => {
    const id = 'robin+sam/2&token=mine';
    const token = 'q7/w+==&p=someone';
    const { pathname, search, searchParams } = new URL(
      unsubscribePath('bake-sale', id, token, 'error=on'),
      'https://signup.example.org',
    );
    const sent = [
      ['p', id],
      ['token', token],
      ['error', 'on'],
    ];
    expect(pathname).toBe('/s/bake-sale/unsubscribe');
    expect([...searchParams]).toEqual(sent);
    // A bare `=` or `/` would read back the same, so compare the query as sent too.
    expect(search).toBe(`?${new URLSearchParams(sent).toString()}`);
  });

  it('encodes the one-click URL the same way', () => {
    expect(reminderUnsubscribePostUrl('par_1', 'a+b/c=')).toBe(
      'https://signup.example.org/api/public/reminder-optout?p=par_1&token=a%2Bb%2Fc%3D',
    );
  });

  it('posts the confirm page to the same route as the one-click URL', () => {
    expect(REMINDER_OPTOUT_API_PATH).toBe('/api/public/reminder-optout');
  });
});

describe('readUnsubscribeStatus', () => {
  it('reads the side each status names', () => {
    expect(readUnsubscribeStatus({ done: 'on' })).toEqual({ done: 'on' });
    expect(readUnsubscribeStatus({ done: 'off' })).toEqual({ done: 'off' });
    expect(readUnsubscribeStatus({ error: 'on' })).toEqual({ error: 'on' });
    expect(readUnsubscribeStatus({ error: 'off' })).toEqual({ error: 'off' });
  });

  it('ignores anything else, rather than refusing it', () => {
    expect(readUnsubscribeStatus({})).toEqual({});
    expect(readUnsubscribeStatus({ error: '1' })).toEqual({});
    expect(readUnsubscribeStatus({ done: 'yes', error: ['on', 'off'] })).toEqual({});
  });
});
