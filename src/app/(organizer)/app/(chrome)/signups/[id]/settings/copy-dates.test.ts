import { describe, expect, it } from 'vitest';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { copyDates } from './copy-dates';

const date = { ref: 'date', fieldType: 'date' };
const what = { ref: 'what', fieldType: 'text' };
const rota = [
  { values: { what: 'Oranges', date: '2026-09-19' } },
  { values: { what: 'Water', date: '2026-09-12' } },
  { values: { what: 'Oranges', date: '2026-10-31' } },
];

describe('copyDates', () => {
  it('names the earliest date with its weekday and year, and that weekday in full', () => {
    expect(copyDates(rota, [what, date], 'en', '2026-09-01')).toEqual({
      first: 'Sat, Sep 12, 2026',
      weekday: 'Saturday',
      passed: false,
    });
  });

  it('says the dates have passed only once the last one is before today', () => {
    expect(copyDates(rota, [what, date], 'en', '2026-10-31')?.passed).toBe(false);
    expect(copyDates(rota, [what, date], 'en', '2026-11-01')?.passed).toBe(true);
  });

  it('is in the organizer’s language', () => {
    const saturday = Date.UTC(2026, 8, 12);
    const inOther = (options: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat(OTHER_LOCALE, { ...options, timeZone: 'UTC' }).format(saturday);
    expect(copyDates(rota, [what, date], OTHER_LOCALE, '2026-09-01')).toEqual({
      first: inOther({ weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }),
      weekday: inOther({ weekday: 'long' }),
      passed: false,
    });
  });

  it('is null when no slot has a date to move', () => {
    expect(copyDates(rota, [what], 'en', '2026-09-01')).toBeNull();
    expect(
      copyDates([{ values: { what: 'Bread', date: '' } }], [what, date], 'en', '2026-09-01'),
    ).toBeNull();
    expect(copyDates([], [what, date], 'en', '2026-09-01')).toBeNull();
  });
});
