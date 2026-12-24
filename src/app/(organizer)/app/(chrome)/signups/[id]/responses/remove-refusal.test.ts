import { describe, expect, it } from 'vitest';
import { TEST_LOCALES } from '@/i18n/testing/locales';
import { getStandInTranslator, getTestTranslator } from '@/i18n/testing/translator';
import { SITE_REFUSAL, standInSiteWords } from '@/lib/testing/site-words';
import { removeRefusal } from './remove-refusal';

const english = {
  responses: getTestTranslator('organizer.responses'),
  errors: getTestTranslator('organizer.errors'),
};

describe('removeRefusal', () => {
  it('says the person is gone for not_found', () => {
    expect(removeRefusal({ code: 'not_found' }, english)).toBe(
      'This person is no longer on this signup. Reload to see the latest.',
    );
  });

  it('says a viewer cannot edit', () => {
    expect(removeRefusal({ code: 'forbidden' }, english)).toBe("You don't have edit access.");
  });

  it.each(['conflict', 'internal', 'unauthorized'] as const)('falls back for %s', (code) => {
    expect(removeRefusal({ code }, english)).toBe("Couldn't remove them. Try again.");
  });

  it('gives the site’s words for a refusal by its own rule, and the general line without any', () => {
    expect(removeRefusal(SITE_REFUSAL, english, standInSiteWords())).toBe(
      'Only Chess club members can sign up here.',
    );
    expect(removeRefusal(SITE_REFUSAL, english)).toBe("Couldn't remove them. Try again.");
  });

  it.each(TEST_LOCALES)('takes each line from the catalog in %s', (locale) => {
    const t = {
      responses: getStandInTranslator(locale, 'organizer.responses'),
      errors: getStandInTranslator(locale, 'organizer.errors'),
    };
    expect(removeRefusal({ code: 'not_found' }, t)).toBe(
      `organizer.responses.remove.refusal.notFound in ${locale}`,
    );
    expect(removeRefusal({ code: 'forbidden' }, t)).toBe(
      `organizer.errors.code.forbidden in ${locale}`,
    );
    expect(removeRefusal({ code: 'internal' }, t)).toBe(
      `organizer.responses.remove.refusal.failed in ${locale}`,
    );
  });
});
