'use client';

import type { Ref } from 'react';
import { useTranslations } from 'next-intl';
import { countFrom } from '@/schemas/slot-field-basics';

type LengthCountProps = {
  length: number;
  max: number;
  hintId: string;
  testId: string;
  ref?: Ref<HTMLSpanElement>;
};

/**
 * A count near the limit, under a box at its right edge, so a box that stops
 * taking characters (or a paste cut short by maxLength) explains itself.
 * Its row is there from the moment the box opens and holds a blank until the
 * count shows, so nothing moves while someone types. It isn't read out on
 * every keystroke: the box is described by the fixed limit.
 */
export function LengthCount({ length, max, hintId, testId, ref }: LengthCountProps) {
  const t = useTranslations('organizer.build.length');
  const showCount = length >= countFrom(max);
  const atLengthLimit = length >= max;

  return (
    <>
      <span
        ref={ref}
        aria-hidden="true"
        data-testid={testId}
        className={`block whitespace-nowrap pt-1 text-right text-[11px] tabular-nums ${atLengthLimit ? 'text-warn' : 'text-ink-soft'}`}
      >
        {showCount
          ? t('count', {
              length,
              max,
              atMax: atLengthLimit ? 'yes' : 'no',
            })
          : '\u00a0'}
      </span>
      <span id={hintId} className="sr-only">
        {t('maxLength', { max })}
      </span>
    </>
  );
}
