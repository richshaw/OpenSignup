import type { CatalogLocale } from '@/i18n/config';
import { TIME_ZONE } from '@/i18n/time-zone';
import { dateRange } from '@/lib/shift-dates';

/** What the Run it again card says about the dates a copy can move. */
export interface CopyDates {
  /** The earliest date in the slots, with its weekday and year: "Sat, Sep 12, 2026". */
  first: string;
  /** That date's day of the week, in full: "Saturday". */
  weekday: string;
  /** Whether every date in the slots is before `today`. */
  passed: boolean;
}

/**
 * The dates the card's New first date would move, as the card words them in
 * `locale`, or null when no slot has a date to move (no date field, or every
 * one blank), and so no box to show. The first date and its weekday give the
 * organizer something to pick against: picking the same weekday keeps every
 * slot on its weekday (`shiftSlotDates`). `passed` says that every date has
 * gone, so a copy left as it is would open with last time's dates.
 *
 * `today` is a YYYY-MM-DD day in UTC, as the server knows no other zone; a
 * slot dated today hasn't passed. Dates are formatted in UTC too, as every
 * slot date is (`formatSlotDate`), so no zone moves one to another day.
 */
export function copyDates(
  slots: readonly { values: Record<string, unknown> }[],
  fields: readonly { ref: string; fieldType: string }[],
  locale: CatalogLocale,
  today: string,
): CopyDates | null {
  const dateRefs = fields.filter((f) => f.fieldType === 'date').map((f) => f.ref);
  const range = dateRange(
    slots.map((slot) => slot.values),
    dateRefs,
  );
  if (range === null) return null;
  const [year, month, day] = range.first.split('-').map(Number) as [number, number, number];
  const at = Date.UTC(year, month - 1, day);
  return {
    first: new Intl.DateTimeFormat(locale, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: TIME_ZONE,
    }).format(at),
    weekday: new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: TIME_ZONE }).format(at),
    passed: range.last < today,
  };
}
