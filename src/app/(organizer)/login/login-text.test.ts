import { describe, expect, it } from 'vitest';
import { createTranslator } from 'use-intl/core';
import { TEST_LOCALES } from '@/i18n/testing/locales';
import { getStandInTranslator, getTestTranslator } from '@/i18n/testing/translator';
import type { Translator } from '@/i18n/translator';
import en from '@/messages/en.json';
import { loginFormText, loginPageText, loginTabTitle } from './login-text';

describe('loginFormText', () => {
  it('is the form’s English, word for word as it read before the catalog', () => {
    expect(loginFormText(getTestTranslator('auth'))).toEqual({
      email: 'Email',
      emailPlaceholder: 'you@example.com',
      send: 'Send magic link',
      sending: 'Sending…',
      sent: 'Sent — check your email',
      sentTo: { before: 'Link sent to ', after: '. Check your inbox.' },
      sendAgain: 'Send again',
      tryAgain: 'Try again',
      didYouMean: { before: 'Did you mean ', after: '?' },
      sendAsTyped: { before: 'No, send it to ', after: '' },
      errors: {
        invalid_email: "That doesn't look like a valid email address.",
        send_failed: "Couldn't send. Please try again.",
        rate_limited:
          'Too many sign-in requests. Wait up to an hour. If we already emailed you a link, you can use that.',
      },
      code: {
        label: 'Opened the email on another device?',
        hint: 'Type the six-digit code from the email to sign in here instead.',
        submit: 'Sign in with code',
        checking: 'Checking…',
        errors: {
          no_email: 'Request a new link first.',
          rate_limited: 'Too many tries. Wait a few minutes, or click the link in the email.',
          expired: 'That code has expired. Request a new link.',
          wrong: 'That code is not right. Check the email and try again.',
          failed: 'Something went wrong. Try again.',
        },
      },
    });
  });

  it.each(TEST_LOCALES)('asks the catalog in %s for every word', (locale) => {
    const text = loginFormText(getStandInTranslator(locale, 'auth'));
    const words = (value: unknown): string[] =>
      typeof value === 'string' ? [value] : Object.values(value as object).flatMap(words);
    // The lines with an address in them are cut where it goes, and the
    // stand-in has no address in it, so all of it comes before.
    const { sentTo, didYouMean, sendAsTyped, ...rest } = text;
    expect(sentTo).toEqual({ before: `auth.form.sentTo in ${locale}`, after: '' });
    expect(didYouMean).toEqual({ before: `auth.form.didYouMean in ${locale}`, after: '' });
    expect(sendAsTyped).toEqual({ before: `auth.form.sendAsTyped in ${locale}`, after: '' });
    for (const word of words(rest)) {
      expect(word).toMatch(new RegExp(`^auth\\.(form|code)\\.[\\w.]+ in ${locale}$`));
    }
    expect(text.errors.rate_limited).toBe(`auth.form.errors.rateLimited in ${locale}`);
    expect(text.code.errors.no_email).toBe(`auth.code.errors.noEmail in ${locale}`);
  });

  // A translation may put the address anywhere in its sentence.
  it.each([
    ['at the start', '{email}: the link is on its way.', '', ': the link is on its way.'],
    ['in the middle', 'We sent {email} a link.', 'We sent ', ' a link.'],
    ['at the end', 'A link went to {email}', 'A link went to ', ''],
  ])('cuts the sent line where the address goes, %s', (_where, sentTo, before, after) => {
    const t = createTranslator({
      locale: 'en',
      namespace: 'auth',
      messages: { ...en, auth: { ...en.auth, form: { ...en.auth.form, sentTo } } },
    }) as unknown as Translator<'auth'>;
    expect(loginFormText(t).sentTo).toEqual({ before, after });
  });

  it.each([
    ['at the start', '{email}?', '', '?'],
    ['in the middle', 'Was it {email} you meant?', 'Was it ', ' you meant?'],
    ['at the end', 'Perhaps {email}', 'Perhaps ', ''],
  ])(
    'cuts the question and its answer where the address goes, %s',
    (_where, message, before, after) => {
      const t = createTranslator({
        locale: 'en',
        namespace: 'auth',
        messages: {
          ...en,
          auth: {
            ...en.auth,
            form: { ...en.auth.form, didYouMean: message, sendAsTyped: message },
          },
        },
      }) as unknown as Translator<'auth'>;
      expect(loginFormText(t).didYouMean).toEqual({ before, after });
      expect(loginFormText(t).sendAsTyped).toEqual({ before, after });
    },
  );
});

describe('loginPageText', () => {
  const t = getTestTranslator('auth');
  const instance = 'Acme Signups';
  const signIn = 'Sign in to Acme Signups';
  const intro = "Enter your email and we'll send you a magic link to sign in. No passwords.";
  const introWithProviders =
    'Continue with a provider below, or get a magic link by email. No passwords.';

  it('reads as it always has for any other destination', () => {
    expect(loginPageText(t, { destination: 'other', instance, withProviders: false })).toEqual({
      heading: signIn,
      connect: null,
      intro,
    });
    expect(loginPageText(t, { destination: 'other', instance, withProviders: true })).toEqual({
      heading: signIn,
      connect: null,
      intro: introWithProviders,
    });
    expect(loginTabTitle(t, 'other')).toBe('Sign in');
  });

  it('tells someone making a signup that this is how they start', () => {
    const tail =
      "to get started. There's no password, and the first time, this sets up your account.";
    expect(loginPageText(t, { destination: 'new_signup', instance, withProviders: false })).toEqual(
      {
        heading: 'Make your signup',
        connect: null,
        intro: `Enter your email and we'll send you a link ${tail}`,
      },
    );
    expect(loginPageText(t, { destination: 'new_signup', instance, withProviders: true })).toEqual({
      heading: 'Make your signup',
      connect: null,
      intro: `Continue with a provider below, or get a link by email ${tail}`,
    });
    expect(loginTabTitle(t, 'new_signup')).toBe('Make your signup');
  });

  it('adds, for someone connecting an app, a line saying so, naming the site', () => {
    expect(loginPageText(t, { destination: 'connect', instance, withProviders: false })).toEqual({
      heading: signIn,
      connect:
        'An app wants to connect to your Acme Signups account. New here? Signing in also sets up your account.',
      intro,
    });
    expect(loginTabTitle(t, 'connect')).toBe('Sign in');
  });

  it.each(TEST_LOCALES)('asks the catalog in %s for every word', (locale) => {
    const stand = getStandInTranslator(locale, 'auth');
    expect(
      loginPageText(stand, { destination: 'new_signup', instance, withProviders: true }),
    ).toEqual({
      heading: `auth.login.start.heading in ${locale}`,
      connect: null,
      intro: `auth.login.start.introWithProviders in ${locale}`,
    });
    expect(
      loginPageText(stand, { destination: 'connect', instance, withProviders: false }),
    ).toEqual({
      heading: `auth.heading in ${locale}`,
      connect: `auth.login.connect in ${locale}`,
      intro: `auth.login.intro in ${locale}`,
    });
    expect(loginTabTitle(stand, 'new_signup')).toBe(`auth.login.start.tabTitle in ${locale}`);
  });
});
