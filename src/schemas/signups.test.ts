import { describe, expect, it } from 'vitest';
import {
  SignupCreateInputSchema,
  SignupSettingsSchema,
  SignupUpdateInputSchema,
  requiresEmail,
  sendsReminders,
  showsNamesAndNotes,
} from './signups';

describe('requiresEmail', () => {
  it.each([
    ['no settings', null, true],
    ['no requireEmail key', { sendReminders: false }, true],
    ['requireEmail true', { requireEmail: true }, true],
    ['requireEmail false', { requireEmail: false }, false],
    ['settings that do not parse', { requireEmail: 'no' }, true],
    // A stored language that has left the list must not make the whole
    // settings object fail, which would ask for an email the organizer turned off.
    ['a language OpenSignup does not offer', { requireEmail: false, locale: 'xx' }, false],
    [
      'a language longer than a language tag',
      { requireEmail: false, locale: 'x'.repeat(36) },
      false,
    ],
    ['a language that is not a string', { requireEmail: false, locale: 7 }, false],
  ])('%s', (_label, settings, expected) => {
    expect(requiresEmail(settings)).toBe(expected);
  });
});

describe('sendsReminders', () => {
  it.each([
    ['no settings', null, true],
    ['no sendReminders key', { requireEmail: false }, true],
    ['sendReminders true', { sendReminders: true }, true],
    ['sendReminders false', { sendReminders: false }, false],
    ['a language OpenSignup does not offer', { sendReminders: false, locale: 'xx' }, false],
    [
      'a language longer than a language tag',
      { sendReminders: false, locale: 'x'.repeat(36) },
      false,
    ],
  ])('%s', (_label, settings, expected) => {
    expect(sendsReminders(settings)).toBe(expected);
  });
});

describe('showsNamesAndNotes', () => {
  it.each([
    ['no settings', null, false],
    // Every row stored before the setting holds showWhoSignedUp: true, which
    // must not put names on its page.
    ['no showNamesAndNotes key', { showWhoSignedUp: true }, false],
    ['showNamesAndNotes true', { showNamesAndNotes: true }, true],
    ['showNamesAndNotes false', { showNamesAndNotes: false }, false],
    ['settings that do not parse', { showNamesAndNotes: 'yes' }, false],
    ['a language OpenSignup does not offer', { showNamesAndNotes: true, locale: 'xx' }, true],
  ])('%s', (_label, settings, expected) => {
    expect(showsNamesAndNotes(settings)).toBe(expected);
  });
});

describe('settings.locale', () => {
  // Lenient on purpose: the services refuse a language the caller sends that
  // isn't offered, but one already stored must still parse.
  it.each(['en', 'xx', 'sv-FI'])('parses a stored %j', (locale) => {
    expect(SignupSettingsSchema.parse({ locale }).locale).toBe(locale);
  });

  it('is absent unless set, with no default', () => {
    expect(SignupSettingsSchema.parse({})).not.toHaveProperty('locale');
  });

  // A stored value only the database could hold must not fail the parse:
  // it reads as no language, and the rest of the settings still count.
  it.each([
    ['longer than a language tag', 'x'.repeat(36)],
    ['a number', 7],
    ['null', null],
  ])('reads a stored value %s as none', (_label, locale) => {
    const parsed = SignupSettingsSchema.parse({ requireEmail: false, locale });
    expect(parsed.locale).toBeUndefined();
    expect(parsed.requireEmail).toBe(false);
  });
});

describe('title', () => {
  // Three spaces pass a length check made before trimming; one space doesn't.
  it.each(['   ', ' a '])('refuses %j on create', (title) => {
    const r = SignupCreateInputSchema.safeParse({ title, settings: {} });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['title']);
  });

  it.each(['   ', ' a '])('refuses %j on update', (title) => {
    const r = SignupUpdateInputSchema.safeParse({ title });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['title']);
  });

  it('trims the title on create', () => {
    const r = SignupCreateInputSchema.parse({ title: ' Bake sale ', settings: {} });
    expect(r.title).toBe('Bake sale');
  });

  it('trims the title on update', () => {
    expect(SignupUpdateInputSchema.parse({ title: ' Bake sale ' }).title).toBe('Bake sale');
  });

  it('says why a title of only spaces is refused, in the Build tab’s words', () => {
    const r = SignupCreateInputSchema.safeParse({ title: '   ', settings: {} });
    expect(r.error?.issues[0]?.message).toBe('Title must be at least 2 characters.');
  });

  // Magic Compose's fitDraftText cuts a title by its raw length, so the limit
  // is on the raw string too: otherwise it would cut a title the schema takes.
  it('checks the 120-character limit before trimming', () => {
    const accepts = (title: string) =>
      SignupCreateInputSchema.safeParse({ title, settings: {} }).success;
    expect(accepts('a'.repeat(120))).toBe(true);
    expect(accepts(`${'a'.repeat(119)}   `)).toBe(false);
  });
});

describe('description', () => {
  it.each(['   ', '\n\n', ' \t\n '])('saves %j as no description on create', (description) => {
    const r = SignupCreateInputSchema.parse({ title: 'Bake sale', description, settings: {} });
    expect(r.description).toBe('');
  });

  it('saves only spaces as no description on update', () => {
    expect(SignupUpdateInputSchema.parse({ description: '   ' }).description).toBe('');
  });

  it('trims the ends and keeps the line breaks inside', () => {
    const r = SignupCreateInputSchema.parse({
      title: 'Bake sale',
      description: '\n Bring a plate.\n\nNut-free, please. \n',
      settings: {},
    });
    expect(r.description).toBe('Bring a plate.\n\nNut-free, please.');
  });

  it('is empty when left out on create, and left alone when left out on update', () => {
    expect(SignupCreateInputSchema.parse({ title: 'Bake sale', settings: {} }).description).toBe(
      '',
    );
    expect(SignupUpdateInputSchema.parse({ title: 'Bake sale' })).not.toHaveProperty('description');
  });
});

describe('tags', () => {
  it('are none when left out on create, and left alone when left out on update', () => {
    expect(SignupCreateInputSchema.parse({ title: 'Bake sale', settings: {} }).tags).toEqual([]);
    expect(SignupUpdateInputSchema.parse({ title: 'Bake sale' })).not.toHaveProperty('tags');
  });

  it('are kept on update when sent', () => {
    expect(SignupUpdateInputSchema.parse({ tags: ['school'] }).tags).toEqual(['school']);
  });
});

describe('visibility', () => {
  it('leaves visibility out of a create that leaves it out', () => {
    const r = SignupCreateInputSchema.parse({ title: 'Snack rota', settings: {} });
    expect(r).not.toHaveProperty('visibility');
  });

  it('accepts unlisted on create, the only value a signup has', () => {
    const r = SignupCreateInputSchema.safeParse({
      title: 'Snack rota',
      settings: {},
      visibility: 'unlisted',
    });
    expect(r.success).toBe(true);
  });

  // Nothing reads visibility: every signup opens for anyone with its link.
  it.each(['public', 'password'])('refuses %s on create', (visibility) => {
    const r = SignupCreateInputSchema.safeParse({ title: 'Snack rota', settings: {}, visibility });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['visibility']);
    expect(r.error?.issues[0]?.message).toBe(
      "visibility can't be changed: anyone with a signup's link can open it",
    );
  });

  it.each(['public', 'unlisted', 'password'])('refuses %s on update', (visibility) => {
    const r = SignupUpdateInputSchema.safeParse({ visibility });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['visibility']);
  });

  it('accepts an update that leaves visibility out', () => {
    expect(SignupUpdateInputSchema.safeParse({ title: 'New' }).success).toBe(true);
  });
});
