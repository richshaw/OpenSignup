import { beforeEach, describe, expect, it, vi } from 'vitest';

let appUrl = 'https://signup.example.org';
vi.mock('./env', () => ({ getEnv: () => ({ NEXT_PUBLIC_APP_URL: appUrl }) }));

const {
  commitmentEditPath,
  commitmentLinks,
  organizerEmailUnsubscribePath,
  organizerEmailUnsubscribePostUrl,
  organizerEmailUnsubscribeUrl,
  printSheetUrl,
  publicSignupUrl,
  reminderUnsubscribePostUrl,
  runAgainUrl,
  unsubscribePath,
} = await import('./links');

describe('absolute links', () => {
  beforeEach(() => {
    appUrl = 'https://signup.example.org';
  });

  it('joins the path onto the configured origin', () => {
    expect(publicSignupUrl('bake-sale')).toBe('https://signup.example.org/s/bake-sale');
  });

  it('does not double the slash when the origin ends in one', () => {
    appUrl = 'https://signup.example.org/';
    expect(reminderUnsubscribePostUrl('par_1', 'tok')).toBe(
      'https://signup.example.org/api/public/reminder-optout?p=par_1&token=tok',
    );
  });
});

describe('printSheetUrl', () => {
  beforeEach(() => {
    appUrl = 'https://signup.example.org';
  });

  // The sheet to print, beside the public link it prints a QR code of.
  it("opens the signup's sheet to print, at its public link with /print after it", () => {
    expect(printSheetUrl('bake-sale')).toBe('https://signup.example.org/s/bake-sale/print');
  });

  it('does not double the slash when the origin ends in one', () => {
    appUrl = 'https://signup.example.org/';
    expect(printSheetUrl('bake-sale')).toBe('https://signup.example.org/s/bake-sale/print');
  });
});

describe('runAgainUrl', () => {
  beforeEach(() => {
    appUrl = 'https://signup.example.org';
  });

  // The button in the email the day after a signup's last slot.
  it('opens the Run it again card on the Settings tab, saying it came from the email', () => {
    expect(runAgainUrl('sig_1', 'email')).toBe(
      'https://signup.example.org/app/signups/sig_1/settings?via=email#use-again',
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

  it('encodes values so they cannot add a parameter', () => {
    expect(unsubscribePath('bake-sale', 'x&done=on', 'a+b/c=', 'error=off')).toBe(
      '/s/bake-sale/unsubscribe?p=x%26done%3Don&token=a%2Bb%2Fc%3D&error=off',
    );
  });

  it('encodes the one-click URL the same way', () => {
    expect(reminderUnsubscribePostUrl('par_1', 'a+b/c=')).toBe(
      'https://signup.example.org/api/public/reminder-optout?p=par_1&token=a%2Bb%2Fc%3D',
    );
  });
});

describe('organizer email opt-out links', () => {
  beforeEach(() => {
    appUrl = 'https://signup.example.org';
  });

  it('opens the confirm page, which reads no session', () => {
    expect(organizerEmailUnsubscribeUrl('org_1', 'tok')).toBe(
      'https://signup.example.org/login/organizer-emails?o=org_1&token=tok',
    );
  });

  it('sends one-click unsubscribe to the API route, never the page', () => {
    expect(organizerEmailUnsubscribePostUrl('org_1', 'tok')).toBe(
      'https://signup.example.org/api/public/organizer-email-optout?o=org_1&token=tok',
    );
  });

  it('adds the outcome of a submit, and encodes the id and token', () => {
    expect(organizerEmailUnsubscribePath('org/1', 'a+b&c=', 'done=off')).toBe(
      '/login/organizer-emails?o=org%2F1&token=a%2Bb%26c%3D&done=off',
    );
  });
});
