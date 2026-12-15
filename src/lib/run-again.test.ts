import { describe, expect, it } from 'vitest';
import {
  lastSlotAt,
  RUN_AGAIN_ENTRY_POINTS,
  runAgainEntryPoint,
  runAgainPath,
  signupFinished,
} from './run-again';
import { SITE_RUN_AGAIN_ENTRY_POINTS } from './site-run-again';

const NOW = Date.parse('2026-06-15T12:00:00Z');
const HOUR = 60 * 60 * 1000;
const at = (offsetHours: number) => new Date(NOW + offsetHours * HOUR);

describe('runAgainPath', () => {
  it('goes to the Settings tab’s Run it again card, saying where it was chosen', () => {
    expect(runAgainPath('sig_1', 'header')).toBe(
      '/app/signups/sig_1/settings?via=header#use-again',
    );
    expect(runAgainPath('sig_1', 'menu')).toBe('/app/signups/sig_1/settings?via=menu#use-again');
  });
});

describe('runAgainEntryPoint', () => {
  it.each(RUN_AGAIN_ENTRY_POINTS)('keeps %s', (via) => {
    expect(runAgainEntryPoint(via)).toBe(via);
  });

  // The query is anyone's to write, and the value goes into the activity log.
  it.each([undefined, null, '', 'Header', 'email', 'header ', ['header'], 1])(
    'drops %j',
    (value) => {
      expect(runAgainEntryPoint(value)).toBeUndefined();
    },
  );
});

describe('SITE_RUN_AGAIN_ENTRY_POINTS', () => {
  // A site's list (./site-run-again.ts), empty in OpenSignup: each goes into a
  // link's query as it is, and into the activity log.
  it.each(SITE_RUN_AGAIN_ENTRY_POINTS)('names %s as site. and a lowercase word', (via) => {
    expect(via).toMatch(/^site\.[a-z][a-z0-9_]*$/);
  });

  it('names each way in once', () => {
    expect(new Set(RUN_AGAIN_ENTRY_POINTS).size).toBe(RUN_AGAIN_ENTRY_POINTS.length);
  });
});

describe('lastSlotAt', () => {
  it('is the latest slot’s time, whatever order the slots are in', () => {
    expect(lastSlotAt([{ slotAt: at(-50) }, { slotAt: at(-30) }, { slotAt: at(-40) }])).toEqual(
      at(-30),
    );
  });

  // A slot with no date could be any time, so the signup can't be told over.
  it('is null while any slot has no time, or there are no slots', () => {
    expect(lastSlotAt([{ slotAt: at(-50) }, { slotAt: null }])).toBeNull();
    expect(lastSlotAt([])).toBeNull();
  });
});

describe('signupFinished', () => {
  const open = { status: 'open' as const, closesAt: null, lastSlotAt: null };

  it.each(['closed', 'archived'] as const)('says a %s signup is finished', (status) => {
    expect(signupFinished({ ...open, status }, NOW)).toBe(true);
  });

  // Its page already reads Closed to people (`shownSignupStatus`).
  it('says an open signup past its closing time is finished', () => {
    expect(signupFinished({ ...open, closesAt: at(-1) }, NOW)).toBe(true);
    expect(signupFinished({ ...open, closesAt: at(1) }, NOW)).toBe(false);
  });

  // A slot's time is its wall-clock time stored as UTC, and a date-only
  // slot's is noon: a day after it, the slot's day is over in every time zone
  // from UTC-12 to UTC+14.
  it('says an open signup is finished once a day has gone by since its last slot', () => {
    expect(signupFinished({ ...open, lastSlotAt: at(-25) }, NOW)).toBe(true);
    expect(signupFinished({ ...open, lastSlotAt: at(-23) }, NOW)).toBe(false);
    expect(signupFinished({ ...open, lastSlotAt: at(5) }, NOW)).toBe(false);
  });

  it('can’t tell an open signup is over while a slot has no time', () => {
    expect(signupFinished(open, NOW)).toBe(false);
  });

  // A draft never ran, whatever its dates say.
  it('never says a draft is finished', () => {
    expect(signupFinished({ status: 'draft', closesAt: at(-100), lastSlotAt: at(-100) }, NOW)).toBe(
      false,
    );
  });
});
