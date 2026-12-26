import { describe, expect, it } from 'vitest';
import { TEST_LOCALES } from '@/i18n/testing/locales';
import { getStandInTranslator, getTestTranslator } from '@/i18n/testing/translator';
import { commitmentStatusLabel } from './commitment-status-label';

const STATUSES = [
  'confirmed',
  'tentative',
  'waitlist',
  'cancelled',
  'no_show',
  'removed',
  'moved',
  'released',
] as const;

describe('commitmentStatusLabel', () => {
  it.each(STATUSES.filter((status) => status !== 'tentative'))(
    'says %s as it is stored, in English',
    (status) => {
      expect(commitmentStatusLabel(status, getTestTranslator('organizer.responses'))).toBe(status);
    },
  );

  // The word every other screen uses for a sign-up that isn't final yet.
  it('says held for a tentative one', () => {
    expect(commitmentStatusLabel('tentative', getTestTranslator('organizer.responses'))).toBe(
      'held',
    );
  });

  it.each(TEST_LOCALES)('takes each status from the catalog in %s', (locale) => {
    const t = getStandInTranslator(locale, 'organizer.responses');
    expect(STATUSES.map((status) => commitmentStatusLabel(status, t))).toEqual([
      `organizer.responses.status.confirmed in ${locale}`,
      `organizer.responses.status.tentative in ${locale}`,
      `organizer.responses.status.waitlist in ${locale}`,
      `organizer.responses.status.cancelled in ${locale}`,
      `organizer.responses.status.noShow in ${locale}`,
      `organizer.responses.status.removed in ${locale}`,
      `organizer.responses.status.moved in ${locale}`,
      `organizer.responses.status.released in ${locale}`,
    ]);
  });
});
