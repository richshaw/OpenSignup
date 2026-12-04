'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import { printedDay } from './printed-day';

/** Nothing to listen for: the day is read once, when the sheet is shown. */
const noChanges = () => () => {};

/**
 * The day on the printed sheet's last line, in the browser's time zone. The
 * server sends the day in UTC as `children`, which shows until the browser
 * has formatted its own, and stays if it never does. Read through
 * `useSyncExternalStore`, whose server snapshot is that UTC day, so the page
 * hydrates without a mismatch and then shows the day where it's printed.
 */
export function LocalDay({
  at,
  locale,
  children,
}: {
  /** When the counts were read, as an ISO instant. */
  at: string;
  /** The signup's language. */
  locale: string;
  children: ReactNode;
}) {
  const day = useSyncExternalStore(
    noChanges,
    () => printedDay(new Date(at), locale),
    () => null,
  );
  return <time dateTime={at}>{day ?? children}</time>;
}
