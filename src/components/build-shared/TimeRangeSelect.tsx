'use client';

import type { CatalogLocale } from '@/i18n/config';
import { timeValueOf } from '@/lib/reminder-fields';
import { TimeSelect } from './TimeSelect';

/** Between the two lists, as between a start and an end on the page (`formatSlotTime`). */
const DASH = '–';

type TimeRangeSelectProps = {
  /** "HH:MM", "HH:MM-HH:MM", or '' for no time. */
  value: string;
  onChange: (value: string) => void;
  /** The start list's name and the end list's, as a screen reader hears them. */
  startLabel: string;
  endLabel: string;
  /** The choice for no start, and for no end, in the reader's language. */
  noTimeLabel: string;
  noEndLabel: string;
  locale: CatalogLocale;
  /** Each list's classes. */
  className?: string;
};

/**
 * A time field's value: a start list and an end list, saved together as one
 * value ("09:00-12:00"), or the start alone while the end is left at "No end
 * time". The end waits for a start, and lists the times after it round the
 * clock, so an end after midnight is the next morning's (`parseTimeValue`).
 * Clearing the start clears the end; a start moved onto the end drops the end.
 */
export function TimeRangeSelect({
  value,
  onChange,
  startLabel,
  endLabel,
  noTimeLabel,
  noEndLabel,
  locale,
  className,
}: TimeRangeSelectProps) {
  const [start = '', end = ''] = value.split('-');
  return (
    // Wraps after the dash where the two lists don't fit on one line.
    <span className="flex flex-wrap items-center gap-1">
      <TimeSelect
        value={start}
        onChange={(next) => onChange(next ? timeValueOf(next, end === next ? null : end) : '')}
        noTimeLabel={noTimeLabel}
        locale={locale}
        className={className}
        aria-label={startLabel}
      />
      <span aria-hidden="true">{DASH}</span>
      <TimeSelect
        value={end}
        onChange={(next) => onChange(timeValueOf(start, next))}
        {...(start ? { after: start, wrap: true } : { disabled: true })}
        noTimeLabel={noEndLabel}
        locale={locale}
        className={className}
        aria-label={endLabel}
      />
    </span>
  );
}
