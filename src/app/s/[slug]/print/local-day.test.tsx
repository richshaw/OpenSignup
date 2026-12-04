// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { OTHER_LOCALE } from '@/i18n/testing/locales';
import { TIME_ZONE } from '@/i18n/time-zone';
import { LocalDay } from './local-day';
import { printedDay } from './printed-day';

// 6pm on December 3 in Los Angeles, already December 4 in UTC.
const EVENING_IN_LOS_ANGELES = '2026-12-04T02:00:00.000Z';

afterEach(() => {
  vi.unstubAllEnvs();
  cleanup();
});

describe('the printed sheet’s day', () => {
  it('is the day in the browser’s time zone, not the server’s', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    render(
      <LocalDay at={EVENING_IN_LOS_ANGELES} locale="en">
        {printedDay(new Date(EVENING_IN_LOS_ANGELES), 'en', TIME_ZONE)}
      </LocalDay>,
    );
    expect(screen.getByText('December 3, 2026')).toHaveAttribute(
      'datetime',
      EVENING_IN_LOS_ANGELES,
    );
  });

  it('is the next day east of UTC once midnight has passed there', () => {
    vi.stubEnv('TZ', 'Pacific/Auckland');
    render(
      <LocalDay at="2026-12-03T12:00:00.000Z" locale="en">
        December 3, 2026
      </LocalDay>,
    );
    expect(screen.getByText('December 4, 2026')).toBeInTheDocument();
  });

  it('is the server’s day in the page it sends, until the browser has its own', () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    const html = renderToString(
      <LocalDay at={EVENING_IN_LOS_ANGELES} locale="en">
        December 4, 2026
      </LocalDay>,
    );
    expect(html).toBe(`<time dateTime="${EVENING_IN_LOS_ANGELES}">December 4, 2026</time>`);
  });

  it('is in the signup’s language', () => {
    vi.stubEnv('TZ', 'UTC');
    const at = new Date(EVENING_IN_LOS_ANGELES);
    render(
      <LocalDay at={EVENING_IN_LOS_ANGELES} locale={OTHER_LOCALE}>
        server
      </LocalDay>,
    );
    expect(screen.getByText(printedDay(at, OTHER_LOCALE, 'UTC'))).toBeInTheDocument();
    expect(printedDay(at, OTHER_LOCALE, 'UTC')).not.toBe(printedDay(at, 'en', 'UTC'));
  });
});
