import { describe, expect, it } from 'vitest';
import { TEST_LOCALES } from '@/i18n/testing/locales';
import { getStandInTranslator, getTestTranslator } from '@/i18n/testing/translator';
import type { FieldType } from '@/schemas/slot-fields';
import {
  checkBeforePublish,
  publishCheckCopy,
  publishCheckTarget,
  readPublishAnswer,
  sitePublishAnswer,
  sitePublishRefusal,
  type PublishCheck,
} from './publish-check';
import { standInPublishWords } from './testing/site-words';

const en = getTestTranslator('organizer.signup.check');

function field(ref: string, fieldType: FieldType = 'text', label: string = ref) {
  return { ref, label, fieldType };
}

function slot(id: string, values: Record<string, unknown>) {
  return { id, values };
}

const what = field('what', 'text', 'What');
const date = field('date', 'date', 'Date');

describe('checkBeforePublish', () => {
  it('finds nothing wrong with slots that say what they are', () => {
    const input = {
      fields: [what, date],
      slots: [slot('s1', { what: 'Setup', date: '2026-11-14' }), slot('s2', { what: 'Cleanup' })],
    };
    expect(checkBeforePublish(input)).toBeNull();
  });

  describe('no_slots', () => {
    it('blocks a signup with no slots', () => {
      expect(checkBeforePublish({ fields: [what], slots: [] })).toEqual({ kind: 'no_slots' });
    });

    it('comes first, even when there are no fields either', () => {
      expect(checkBeforePublish({ fields: [], slots: [] })).toEqual({ kind: 'no_slots' });
    });
  });

  describe('no_fields', () => {
    it('blocks a signup whose slots have no fields to show', () => {
      expect(checkBeforePublish({ fields: [], slots: [slot('s1', {})] })).toEqual({
        kind: 'no_fields',
      });
    });

    it('comes before values held under a ref that is not a field', () => {
      expect(checkBeforePublish({ fields: [], slots: [slot('s1', { what: 'TBD' })] })).toEqual({
        kind: 'no_fields',
      });
    });
  });

  describe('all_blank', () => {
    it('blocks when every slot has no value in any field, pointing at the first', () => {
      const input = {
        fields: [what, date],
        slots: [
          slot('s1', {}),
          slot('s2', { what: '', date: null }),
          slot('s3', { what: undefined }),
        ],
      };
      expect(checkBeforePublish(input)).toEqual({ kind: 'all_blank', slotId: 's1', slotCount: 3 });
    });

    it('blocks the one empty slot a signup made by hand starts with', () => {
      expect(checkBeforePublish({ fields: [what, date], slots: [slot('s1', {})] })).toEqual({
        kind: 'all_blank',
        slotId: 's1',
        slotCount: 1,
      });
    });

    it('counts a value of only spaces as empty', () => {
      const input = {
        fields: [what],
        slots: [slot('s1', { what: '   ' }), slot('s2', { what: '\n\t' })],
      };
      expect(checkBeforePublish(input)).toEqual({ kind: 'all_blank', slotId: 's1', slotCount: 2 });
    });

    it('ignores values under refs that are not fields', () => {
      const input = { fields: [what], slots: [slot('s1', { gone: 'Setup' })] };
      expect(checkBeforePublish(input)).toEqual({ kind: 'all_blank', slotId: 's1', slotCount: 1 });
    });

    it('lets blank slots through when another slot has a value', () => {
      const input = { fields: [what], slots: [slot('s1', {}), slot('s2', { what: 'Setup' })] };
      expect(checkBeforePublish(input)).toBeNull();
    });

    it('counts 0 as a value', () => {
      const count = field('count', 'number');
      expect(checkBeforePublish({ fields: [count], slots: [slot('s1', { count: 0 })] })).toBeNull();
    });

    it('lets a date-only signup through, its slots differing only by date', () => {
      const input = {
        fields: [date],
        slots: [
          slot('s1', { date: '2026-11-12' }),
          slot('s2', { date: '2026-11-13' }),
          slot('s3', { date: '2026-11-14' }),
        ],
      };
      expect(checkBeforePublish(input)).toBeNull();
    });
  });

  it('lets slots that say TBD, TBC or TBA through: the organizer may mean it', () => {
    const input = {
      fields: [what, date],
      slots: [
        slot('s1', { what: 'TBD', date: '2026-11-14' }),
        slot('s2', { what: 'Cashier TBC' }),
        slot('s3', { what: 'Room TBA' }),
      ],
    };
    expect(checkBeforePublish(input)).toBeNull();
  });
});

describe('publishCheckCopy', () => {
  it('asks for a slot when there are none', () => {
    expect(publishCheckCopy({ kind: 'no_slots' }, en)).toEqual({
      title: 'Nothing to sign up for yet',
      text: 'There are no slots yet. Add one, then publish.',
      fix: 'Add a slot',
      secondary: 'Not now',
    });
  });

  it('asks for a field when there are none, with no fix to offer', () => {
    expect(publishCheckCopy({ kind: 'no_fields' }, en)).toEqual({
      title: 'Nothing to sign up for yet',
      text: 'Add a field that says what people sign up for, then publish.',
      fix: null,
      secondary: 'Not now',
    });
  });

  it('says the slot is empty when there is one', () => {
    expect(publishCheckCopy({ kind: 'all_blank', slotId: 's1', slotCount: 1 }, en)).toEqual({
      title: 'Nothing to sign up for yet',
      text: 'The slot is empty. Say what people sign up for, then publish.',
      fix: 'Fill it in',
      secondary: 'Not now',
    });
  });

  it('says every slot is empty when there are several', () => {
    expect(publishCheckCopy({ kind: 'all_blank', slotId: 's1', slotCount: 4 }, en)).toMatchObject({
      text: 'Every slot is empty. Say what people sign up for, then publish.',
    });
  });

  it.each(TEST_LOCALES)('takes every word from the catalog in %s', (locale) => {
    const t = getStandInTranslator(locale, 'organizer.signup.check');
    const words = (key: string) => `organizer.signup.check.${key} in ${locale}`;
    expect(publishCheckCopy({ kind: 'no_slots' }, t)).toEqual({
      title: words('title'),
      text: words('noSlots'),
      fix: words('addSlot'),
      secondary: words('notNow'),
    });
    expect(publishCheckCopy({ kind: 'no_fields' }, t)).toMatchObject({ text: words('noFields') });
    expect(publishCheckCopy({ kind: 'all_blank', slotId: 's1', slotCount: 2 }, t)).toMatchObject({
      text: words('allBlank'),
      fix: words('fillIn'),
    });
  });
});

describe('publishCheckTarget', () => {
  it('opens the first slot of an empty signup, focus in its first field', () => {
    expect(publishCheckTarget({ kind: 'all_blank', slotId: 's1', slotCount: 3 })).toEqual({
      slotId: 's1',
    });
  });

  it('adds a slot when there are none, and has nowhere to go without fields', () => {
    expect(publishCheckTarget({ kind: 'no_slots' })).toEqual({ slotId: null });
    expect(publishCheckTarget({ kind: 'no_fields' })).toBeNull();
  });

  it('has a target exactly when the copy offers a fix', () => {
    const checks: PublishCheck[] = [
      { kind: 'no_slots' },
      { kind: 'no_fields' },
      { kind: 'all_blank', slotId: 's1', slotCount: 1 },
    ];
    for (const check of checks) {
      expect(publishCheckTarget(check) !== null).toBe(publishCheckCopy(check, en).fix !== null);
    }
  });
});

describe('sitePublishRefusal', () => {
  const words = standInPublishWords();
  const details = {
    reason: 'site.no_venue',
    values: { count: 2 },
    href: '/app/venues',
  };

  it("gives the site's words, filled in from the refusal's values, and its link", () => {
    expect(sitePublishRefusal(words, details)).toEqual({
      name: 'no_venue',
      title: 'Add a venue first',
      body: '2 slots have no venue.',
      action: 'Add a venue',
      link: { href: '/app/venues', label: 'Add a venue' },
      dismiss: 'Later',
    });
  });

  it('has a link only with both a page to go to and words for it', () => {
    const noPage = { reason: details.reason, values: details.values };
    expect(sitePublishRefusal(words, noPage)?.link).toBeNull();
    expect(sitePublishRefusal(words, { reason: 'site.not_today', href: '/app/venues' })).toEqual({
      name: 'not_today',
      title: 'Not today',
      body: 'Come back tomorrow.',
      action: null,
      link: null,
      dismiss: null,
    });
  });

  it('is null for a reason the site has no title and body for, or a site with no words', () => {
    expect(sitePublishRefusal(words, { reason: 'site.half_worded' })).toBeNull();
    expect(sitePublishRefusal(words, { reason: 'site.other' })).toBeNull();
    expect(sitePublishRefusal(undefined, details)).toBeNull();
  });

  it("is null for a refusal that isn't the site's", () => {
    expect(sitePublishRefusal(words, { reason: 'no_slots' })).toBeNull();
    expect(sitePublishRefusal(words, undefined)).toBeNull();
  });

  it("shows in the check's panel, with our Not now where the site has no words for it", () => {
    expect(sitePublishAnswer(sitePublishRefusal(words, details)!, en)).toEqual({
      check: { kind: 'site' },
      copy: {
        title: 'Add a venue first',
        text: '2 slots have no venue.',
        fix: 'Add a venue',
        secondary: 'Later',
      },
      target: null,
      href: '/app/venues',
    });
    const plain = sitePublishRefusal(words, { reason: 'site.not_today' })!;
    expect(sitePublishAnswer(plain, en)).toEqual({
      check: { kind: 'site' },
      copy: { title: 'Not today', text: 'Come back tomorrow.', fix: null, secondary: 'Not now' },
      target: null,
    });
  });

  it('has its buttons answer where the site says so, but not one with no words, nor a link', () => {
    const noPage = sitePublishRefusal(words, { ...details, href: undefined })!;
    expect(sitePublishAnswer(noPage, en, ['action', 'dismiss'])).toMatchObject({
      copy: { fix: 'Add a venue', secondary: 'Later' },
      answers: { fix: 'no_venue.action', secondary: 'no_venue.dismiss' },
    });
    const withPage = sitePublishAnswer(sitePublishRefusal(words, details)!, en, [
      'action',
      'dismiss',
    ]);
    expect(withPage).toMatchObject({
      href: '/app/venues',
      answers: { secondary: 'no_venue.dismiss' },
    });
    expect(withPage.answers).not.toHaveProperty('fix');
    const plain = sitePublishRefusal(words, { reason: 'site.not_today' })!;
    expect(sitePublishAnswer(plain, en, ['action', 'dismiss'])).not.toHaveProperty('answers');
  });
});

describe('readPublishAnswer', () => {
  const buttons = { no_venue: ['action', 'dismiss'], not_today: ['dismiss'] } as const;

  it('reads back what a button sends', () => {
    expect(readPublishAnswer('no_venue.action', buttons)).toEqual({
      name: 'no_venue',
      button: 'action',
    });
    expect(readPublishAnswer('not_today.dismiss', buttons)).toEqual({
      name: 'not_today',
      button: 'dismiss',
    });
  });

  it.each(['not_today.action', 'other.dismiss', 'no_venue', '', null, undefined])(
    'takes %j for no answer',
    (sent) => {
      expect(readPublishAnswer(sent, buttons)).toBeNull();
    },
  );
});
