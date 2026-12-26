'use client';

import { ChevronDown } from 'lucide-react';
import type { ComponentProps } from 'react';
import type { CatalogLocale } from '@/i18n/config';
import { parseTimeValue, timeValueOf } from '@/lib/reminder-fields';
import { TIME_RANGE_DASH } from '@/lib/slot-label';
import { TimeSelect } from './TimeSelect';

/**
 * How each list is drawn where it fills a slot editor's cell, and where it
 * sits in a group's heading. The browser's own arrow is off, and the list
 * gets the chevron the Build tab's other pickers have (`EnumPicker`): the same
 * size and colour, as far in from the right as theirs and the date box's
 * calendar. In a cell, a list with no time chosen reads in grey, as the List
 * picker's "Choose…" does, while the times in the open list stay dark. In a
 * heading each list is only as wide as the time it shows, as a List field's
 * heading is, where the browser can size it so (`field-sizing`).
 */
const LOOKS = {
  cell: {
    // The list fills its half as a flex item rather than by `w-full`: a
    // select with a width in percent counts as no width at all when the row
    // asks what its lists need (`CELL_ROW`).
    wrapper: 'relative flex',
    list:
      'min-w-0 flex-1 cursor-pointer appearance-none pr-7 ' +
      '[&[data-empty]]:text-ink-soft [&_option]:text-ink',
    // The list's 1px border, then the List picker's padding (px-2.5).
    chevron: 'right-[11px]',
  },
  heading: {
    wrapper: 'relative inline-block',
    list: 'appearance-none pr-[21px] [field-sizing:content]',
    chevron: 'right-1.5',
  },
} as const;

type Variant = keyof typeof LOOKS;

/**
 * A cell's two lists share its width equally, the end's half beginning with
 * the dash, while each half is at least as wide as its words. Where the two
 * don't fit side by side, in whatever language, the end goes under the start
 * with its dash, as one: "9:00 AM", then "– 12:00 PM". A half wider than the
 * whole cell is cut to it (`max-w-full`) rather than spilling out. The slot
 * editor makes its columns wide enough for both wherever a Time field is in
 * them (`FIELD_GRID`), so stacking is a fallback, not the rule.
 */
const CELL_ROW = 'flex flex-wrap items-center gap-x-1 gap-y-1.5';
const CELL_HALF = 'max-w-full flex-[1_1_0%]';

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
  /** The heading over the end list's times after midnight ("Next day"). */
  nextDayLabel: string;
  locale: CatalogLocale;
  /** Each list's box: its border, padding and text. */
  className?: string;
  /** The dash's text: grey beside boxes, the heading's own type in a heading. */
  dashClassName?: string;
  /**
   * `cell`, the default: fills a slot editor's cell. `heading`: one line in a
   * group's heading, with the end list only where the group has an end.
   */
  variant?: Variant;
};

/**
 * A time field's value: a start list and an end list, saved together as one
 * value ("09:00-12:00"), or the start alone while the end is left at "No end
 * time". The end waits for a start, and lists the times after it round the
 * clock, so an end after midnight is the next morning's (`parseTimeValue`),
 * those times under their own heading.
 * Clearing the start clears the end; a start moved onto the end, past an end
 * on the same day, or into the day before an end after midnight, drops the
 * end (`endAfterMove`).
 */
export function TimeRangeSelect({
  value,
  onChange,
  startLabel,
  endLabel,
  noTimeLabel,
  noEndLabel,
  nextDayLabel,
  locale,
  className = '',
  dashClassName = 'text-ink-soft',
  variant = 'cell',
}: TimeRangeSelectProps) {
  const time = parseTimeValue(value);
  const start = time?.start ?? '';
  const end = time?.end ?? '';
  const startList = (
    <TimeList
      variant={variant}
      wrapperClassName={variant === 'cell' ? CELL_HALF : ''}
      value={start}
      onChange={(next) => onChange(next ? timeValueOf(next, endAfterMove(start, end, next)) : '')}
      noTimeLabel={noTimeLabel}
      locale={locale}
      className={className}
      aria-label={startLabel}
    />
  );
  const dash = (
    <span aria-hidden="true" className={dashClassName}>
      {TIME_RANGE_DASH}
    </span>
  );
  const endList = (
    <TimeList
      variant={variant}
      wrapperClassName={variant === 'cell' ? 'min-w-0 flex-1' : ''}
      value={end}
      onChange={(next) => onChange(timeValueOf(start, next))}
      {...(start ? { after: start, nextDayLabel } : { disabled: true })}
      noTimeLabel={noEndLabel}
      locale={locale}
      className={className}
      aria-label={endLabel}
    />
  );
  if (variant === 'heading') {
    // A heading reads as its slots do: "9:00 AM" alone where they have no
    // end, rather than "9:00 AM – No end time" in large type over every group.
    // An end is given in a slot's editor; once a group has one, its heading
    // can change it or take it off.
    return (
      <span className="inline-flex flex-wrap items-center gap-1">
        {startList}
        {end && dash}
        {end && endList}
      </span>
    );
  }
  return (
    <span className={CELL_ROW}>
      {startList}
      <span className={`flex items-center gap-1 ${CELL_HALF}`}>
        {dash}
        {endList}
      </span>
    </span>
  );
}

/**
 * The end a range keeps when its start moves to `next`. A start moved onto the
 * end, or at or past an end on the same day, drops it: keeping it would turn a
 * morning shift into one that runs overnight, unasked. An end already after
 * midnight (earlier than its start) stays while the start moves within the
 * night, later in the evening or on past midnight before it; a start moved into
 * the day between that end and the old start drops it, since keeping it would
 * stretch a 22:00–02:00 shift moved to 03:00 into 23 hours.
 */
function endAfterMove(start: string, end: string, next: string): string | null {
  if (!end || end === next) return null;
  if (end > start) return next >= end ? null : end;
  return next > end && next < start ? null : end;
}

type TimeListProps = ComponentProps<typeof TimeSelect> & {
  variant: Variant;
  wrapperClassName?: string;
};

/** One of the two lists, with its chevron (`LOOKS`). */
function TimeList({ variant, wrapperClassName = '', className = '', ...props }: TimeListProps) {
  const looks = LOOKS[variant];
  return (
    <span className={`${looks.wrapper} ${wrapperClassName}`}>
      <TimeSelect
        {...props}
        data-empty={props.value === '' || undefined}
        className={`peer ${className} ${looks.list} disabled:cursor-not-allowed disabled:opacity-50`}
      />
      <ChevronDown
        size={11}
        aria-hidden="true"
        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 text-ink-soft peer-disabled:opacity-50 ${looks.chevron}`}
      />
    </span>
  );
}
