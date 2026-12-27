'use client';

import type { Ref } from 'react';
import { useTranslations } from 'next-intl';
import { countFrom } from '@/schemas/slot-field-basics';

type LengthCountProps = {
  /** How many characters the box holds now. */
  length: number;
  /** The box's `maxLength`. */
  max: number;
  /** The id of the hint, which the box names in its `aria-describedby`. */
  hintId: string;
  testId: string;
  /** The count on screen, for a caller that has to scroll it into view. */
  ref?: Ref<HTMLSpanElement>;
};

/**
 * Goes under a text box with a maximum length, and shows how much of it is
 * used ("52/60") once the text gets near it. Without it, a box that stops
 * taking letters, or keeps only the start of what was pasted, looks broken.
 *
 * A screen reader gets the limit once, from the hint, when the box takes
 * focus. The count is hidden from it, or it would be read out at every key.
 */
export function LengthCount({ length, max, hintId, testId, ref }: LengthCountProps) {
  const t = useTranslations('organizer.build.length');
  const atMax = length >= max;
  return (
    <>
      <span
        ref={ref}
        aria-hidden="true"
        data-testid={testId}
        className={`block whitespace-nowrap pt-1 text-right text-[11px] tabular-nums ${atMax ? 'text-warn' : 'text-ink-soft'}`}
      >
        {/* The space keeps the line's height, so the count moves nothing when it shows. */}
        {length >= countFrom(max)
          ? t('count', { length, max, atMax: atMax ? 'yes' : 'no' })
          : '\u00a0'}
      </span>
      <span id={hintId} className="sr-only">
        {t('maxLength', { max })}
      </span>
    </>
  );
}
