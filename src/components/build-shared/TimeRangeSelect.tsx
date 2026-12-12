'use client';

import { ChevronDown } from 'lucide-react';
import type { ComponentProps } from 'react';
import type { CatalogLocale } from '@/i18n/config';
import { timeValueOf } from '@/lib/reminder-fields';
import { TimeSelect } from './TimeSelect';

/** Between the two lists, as between a start and an end on the page (`formatSlotTime`). */
const DASH = '–';

/**
 * How each list is drawn where it fills a slot editor's cell, and where it
 * sits in a group's heading. The browser's own arrow is off, and the list
 * gets the chevron the Build tab's other pickers have (`EnumPicker`): the same
 * size and colour, as far in from the right as theirs and the date box's
 * calendar. In a heading each list is only as wide as the time it shows, as a
 * List field's heading is, where the browser can size it so (`field-sizing`).
 */
const LOOKS = {
  cell: {
    wrapper: 'relative block min-w-0',
    list: 'block w-full appearance-none pr-7',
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
 * Side by side, the two lists need about 16.5rem in the language with the
 * longest words ("Keine Endzeit" beside "Keine Uhrzeit"). In a narrower cell,
 * as on a computer, where a slot editor puts three to five fields in a row,
 * the end goes under the start: "9:00 AM", then "– 12:00 PM".
 */
const CELL_GRID =
  'grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1 gap-y-1.5 ' +
  '[@container(min-width:17rem)]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]';
const CELL_START = 'col-span-2 [@container(min-width:17rem)]:col-span-1';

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
  /** Each list's box: its border, padding and text. */
  className?: string;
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
  className = '',
  variant = 'cell',
}: TimeRangeSelectProps) {
  const [start = '', end = ''] = value.split('-');
  const startList = (
    <TimeList
      variant={variant}
      wrapperClassName={variant === 'cell' ? CELL_START : ''}
      value={start}
      onChange={(next) => onChange(next ? timeValueOf(next, end === next ? null : end) : '')}
      noTimeLabel={noTimeLabel}
      locale={locale}
      className={className}
      aria-label={startLabel}
    />
  );
  const dash = (
    <span aria-hidden="true" className="text-ink-soft">
      {DASH}
    </span>
  );
  const endList = (
    <TimeList
      variant={variant}
      value={end}
      onChange={(next) => onChange(timeValueOf(start, next))}
      {...(start ? { after: start, wrap: true } : { disabled: true })}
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
    // The cell is the container its grid asks about (`CELL_GRID`).
    <span className="block [container-type:inline-size]">
      <span className={CELL_GRID}>
        {startList}
        {dash}
        {endList}
      </span>
    </span>
  );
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
