import { describe, expect, it } from 'vitest';
import { isSiteReason, siteRefusal, type SiteWords } from './site-refusal';
import { SITE_REFUSAL, standInSiteWords } from './testing/site-words';

describe('siteRefusal', () => {
  const words = standInSiteWords();

  it("gives the site's words, filled in from the refusal's values", () => {
    expect(siteRefusal(words, SITE_REFUSAL.details)).toEqual({
      line: 'Only Chess club members can sign up here.',
    });
  });

  it('has no line for a reason the site has no words for, or a site with none', () => {
    expect(siteRefusal(words, { reason: 'site.closed_today' })).toEqual({ line: null });
    expect(siteRefusal(undefined, SITE_REFUSAL.details)).toEqual({ line: null });
  });

  it("is null for a reason that isn't a site's", () => {
    for (const reason of ['capacity_full', 'site.', 'site.a.b', 'site.has space', 'sitex.y', 7]) {
      expect(siteRefusal(words, { reason })).toBeNull();
    }
    expect(siteRefusal(words, undefined)).toBeNull();
    expect(siteRefusal(words, {})).toBeNull();
  });

  it('passes on only values that are strings or numbers', () => {
    const asked: unknown[] = [];
    const spy: SiteWords = Object.assign(
      (key: string, values?: Record<string, string | number>) => {
        asked.push(values);
        return key;
      },
      { has: () => true },
    );
    siteRefusal(spy, {
      reason: 'site.members_only',
      values: { club: 'Chess', seats: 3, html: { toString: () => '<b>' }, gone: null },
    });
    siteRefusal(spy, { reason: 'site.members_only' });
    expect(asked).toEqual([{ club: 'Chess', seats: 3 }, {}]);
  });
});

describe('isSiteReason', () => {
  it("is true only for `site.` and a name of letters, digits and underscores", () => {
    for (const reason of ['site.members_only', 'site.closedToday2', 'site._x']) {
      expect(isSiteReason(reason)).toBe(true);
    }
    for (const reason of [
      'site.',
      'site.a.b',
      'site.a-b',
      'site.has space',
      'site.members_only\n',
      'capacity_full',
      ['site.x'],
      7,
      undefined,
    ]) {
      expect(isSiteReason(reason)).toBe(false);
    }
  });
});
