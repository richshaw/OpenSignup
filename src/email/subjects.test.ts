import { describe, expect, it } from 'vitest';
import { CATALOG_LOCALES, type CatalogLocale } from '@/i18n/config';
import { TEST_LOCALES } from '@/i18n/testing/locales';
import { getPrecompiledTranslator } from '@/i18n/testing/precompiled';
import { getStandInTranslator, getTestTranslator } from '@/i18n/testing/translator';
import { getTranslator, type Translator } from '@/i18n/translator';
import {
  confirmationSubject,
  draftNudgeSubject,
  endedEmailSubject,
  reminderSubject,
  signInSubject,
  slotChangedSubject,
  unseenEmailSubject,
} from './subjects';

const en = getTestTranslator('email.subject');

/** Swedish from its catalog. A translator takes any language with one, shipped or not. */
const sv = getTranslator('sv', 'email.subject', {
  onError: (error) => {
    throw error;
  },
});

describe('email subjects', () => {
  it('leads with the signup title, then the slot values', () => {
    expect(confirmationSubject(en, 'Spring Book Fair Volunteers', 'Wed, Sep 9 · 13:00')).toBe(
      "You're signed up: Spring Book Fair Volunteers · Wed, Sep 9 · 13:00",
    );
    expect(reminderSubject(en, 'Spring Book Fair Volunteers', 'Wed, Sep 9 · 13:00')).toBe(
      'Reminder: Spring Book Fair Volunteers · Wed, Sep 9 · 13:00',
    );
  });

  it('says the time changed on a reminder that follows one for another time', () => {
    expect(reminderSubject(en, 'Spring Book Fair Volunteers', 'Wed, Sep 9 · 13:00', true)).toBe(
      'Time changed: Spring Book Fair Volunteers · Wed, Sep 9 · 13:00',
    );
  });

  it('says the time changed when the organizer moves the slot', () => {
    expect(slotChangedSubject(en, 'Spring Book Fair Volunteers', 'Thu, Sep 10 · 13:00')).toBe(
      'Time changed: Spring Book Fair Volunteers · Thu, Sep 10 · 13:00',
    );
  });

  it('omits the separator when the slot has nothing to summarise', () => {
    expect(confirmationSubject(en, 'Bake Sale', '')).toBe("You're signed up: Bake Sale");
    expect(reminderSubject(en, 'Bake Sale', '')).toBe('Reminder: Bake Sale');
  });

  it('prints a title and slot as they are, whatever characters they hold', () => {
    // Values go into a message, never through ICU's parser: braces, tags, a
    // `#` or an apostrophe come out as typed.
    expect(confirmationSubject(en, "Pat's {big} <b>day</b> #1", "it's 100% {x}")).toBe(
      "You're signed up: Pat's {big} <b>day</b> #1 · it's 100% {x}",
    );
  });

  it('words each subject in Swedish', () => {
    expect(confirmationSubject(sv, 'Vårloppis', 'lör 2 maj · 13:00')).toBe(
      'Du är anmäld: Vårloppis · lör 2 maj · 13:00',
    );
    expect(reminderSubject(sv, 'Vårloppis', 'lör 2 maj · 13:00')).toBe(
      'Påminnelse: Vårloppis · lör 2 maj · 13:00',
    );
    expect(reminderSubject(sv, 'Vårloppis', 'sön 3 maj · 13:00', true)).toBe(
      'Ny tid: Vårloppis · sön 3 maj · 13:00',
    );
    expect(slotChangedSubject(sv, 'Vårloppis', 'sön 3 maj · 13:00')).toBe(
      'Ny tid: Vårloppis · sön 3 maj · 13:00',
    );
    expect(confirmationSubject(sv, 'Vårloppis', '')).toBe('Du är anmäld: Vårloppis');
  });
});

describe('the sign-in email’s subject', () => {
  it('is the English it always was', () => {
    expect(signInSubject(getTestTranslator('auth.email'))).toBe('Sign in to OpenSignup');
  });

  it.each(TEST_LOCALES)('comes from the catalog in %s', (locale) => {
    expect(signInSubject(getStandInTranslator(locale, 'auth.email'))).toBe(
      `auth.email.subject in ${locale}`,
    );
  });
});

describe('the subject of the email about an unpublished draft', () => {
  it('says the draft is ready to publish, and names it', () => {
    expect(draftNudgeSubject(getTestTranslator('organizer.draftEmail'), 'Snack duty')).toBe(
      'Ready to publish: Snack duty',
    );
  });

  it('prints the title as it is, whatever characters it holds', () => {
    expect(
      draftNudgeSubject(getTestTranslator('organizer.draftEmail'), "Pat's {big} <b>day</b> #1"),
    ).toBe("Ready to publish: Pat's {big} <b>day</b> #1");
  });

  it.each(TEST_LOCALES)('comes from the catalog in %s', (locale) => {
    expect(draftNudgeSubject(getStandInTranslator(locale, 'organizer.draftEmail'), 'x')).toBe(
      `organizer.draftEmail.subject in ${locale}`,
    );
  });

  it.each(CATALOG_LOCALES)('is the same from the precompiled %s catalog', async (locale) => {
    const raw = getTranslator(locale, 'organizer.draftEmail', {
      onError: (error) => {
        throw error;
      },
    });
    const precompiled = await getPrecompiledTranslator(locale, 'organizer.draftEmail');
    for (const title of ['Snack duty', "Pat's {big} <b>day</b> #1", '']) {
      expect(draftNudgeSubject(precompiled, title)).toBe(draftNudgeSubject(raw, title));
    }
  });
});

describe('the subject of the email after a signup is over', () => {
  const t = getTestTranslator('organizer.endedEmail');

  // Counted and worded as the signup's header counts them.
  it('says the signup is over and how many spots were taken', () => {
    expect(endedEmailSubject(t, 'Snack duty', 12)).toBe('Snack duty is over: 12 spots taken');
    expect(endedEmailSubject(t, 'Snack duty', 1)).toBe('Snack duty is over: 1 spot taken');
  });

  it('writes a large count without a separator, as the header does', () => {
    expect(endedEmailSubject(t, 'Snack duty', 1200)).toBe('Snack duty is over: 1200 spots taken');
  });

  it('prints the title as it is, whatever characters it holds', () => {
    expect(endedEmailSubject(t, "Pat's {big} <b>day</b> #1", 2)).toBe(
      "Pat's {big} <b>day</b> #1 is over: 2 spots taken",
    );
  });

  it.each(TEST_LOCALES)('comes from the catalog in %s', (locale) => {
    expect(endedEmailSubject(getStandInTranslator(locale, 'organizer.endedEmail'), 'x', 3)).toBe(
      `organizer.endedEmail.subject in ${locale}`,
    );
  });

  it.each(CATALOG_LOCALES)('is the same from the precompiled %s catalog', async (locale) => {
    const raw = getTranslator(locale, 'organizer.endedEmail', {
      onError: (error) => {
        throw error;
      },
    });
    const precompiled = await getPrecompiledTranslator(locale, 'organizer.endedEmail');
    for (const [title, taken] of [
      ['Snack duty', 1],
      ["Pat's {big} <b>day</b> #1", 1200],
      ['', 0],
    ] as const) {
      expect(endedEmailSubject(precompiled, title, taken)).toBe(
        endedEmailSubject(raw, title, taken),
      );
    }
  });
});

describe('the subject of the email about a signup nobody has signed up for', () => {
  const t = getTestTranslator('organizer.unseenEmail');

  // The Responses tab's words, never that nobody opened it: a visit can go
  // uncounted, a sign-up can't.
  it('says nobody has signed up yet, and names the signup', () => {
    expect(unseenEmailSubject(t, 'Snack duty')).toBe('Nobody has signed up for Snack duty yet');
  });

  it('prints the title as it is, whatever characters it holds', () => {
    expect(unseenEmailSubject(t, "Pat's {big} <b>day</b> #1")).toBe(
      "Nobody has signed up for Pat's {big} <b>day</b> #1 yet",
    );
  });

  it.each(TEST_LOCALES)('comes from the catalog in %s', (locale) => {
    expect(unseenEmailSubject(getStandInTranslator(locale, 'organizer.unseenEmail'), 'x')).toBe(
      `organizer.unseenEmail.subject in ${locale}`,
    );
  });

  it.each(CATALOG_LOCALES)('is the same from the precompiled %s catalog', async (locale) => {
    const raw = getTranslator(locale, 'organizer.unseenEmail', {
      onError: (error) => {
        throw error;
      },
    });
    const precompiled = await getPrecompiledTranslator(locale, 'organizer.unseenEmail');
    for (const title of ['Snack duty', "Pat's {big} <b>day</b> #1", '']) {
      expect(unseenEmailSubject(precompiled, title)).toBe(unseenEmailSubject(raw, title));
    }
  });
});

/**
 * The confirmation is sent from the web process, which formats the catalogs
 * Next precompiled; reminders and slot-change emails from the worker, which
 * formats the raw JSON as vitest does. Both must write the same subject, as
 * the worker's own run of these messages under tsx checks for its side
 * (scripts/render-messages.ts).
 */
describe('email subjects from the precompiled catalogs', () => {
  const titles = ['Spring Book Fair Volunteers', "Pat's {big} <b>day</b> #1", ''];
  const summaries = ['Wed, Sep 9 · 1:00\u00a0PM · Front desk', '', "it's 100% {x}"];
  const each = (t: Translator<'email.subject'>) =>
    titles.flatMap((title) =>
      summaries.flatMap((summary) => [
        confirmationSubject(t, title, summary),
        reminderSubject(t, title, summary),
        reminderSubject(t, title, summary, true),
        slotChangedSubject(t, title, summary),
      ]),
    );

  it.each<[CatalogLocale, Translator<'email.subject'>]>(
    CATALOG_LOCALES.map((locale) => [
      locale,
      getTranslator(locale, 'email.subject', {
        onError: (error) => {
          throw error;
        },
      }),
    ]),
  )('are the ones the raw %s catalog gives', async (locale, raw) => {
    const precompiled = await getPrecompiledTranslator(locale, 'email.subject');
    expect(each(precompiled)).toEqual(each(raw));
  });
});
