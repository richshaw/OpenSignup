/**
 * The check Publish runs on a draft, read fresh from the database: whether the
 * page would give people nothing to sign up for. Any problem it finds blocks
 * the publish. Only what the code can prove is reported, and only the first
 * problem, since the panel shows one at a time.
 *
 * Reads the slots and their fields, never the title or description: the slots
 * are what people sign up for. Only the values under the signup's own field
 * refs count.
 */

import type { Translator } from '@/i18n/translator';
import { isBlankSlotValue } from '@/lib/blank-slot-value';
import { siteRefusal, type SITE_PUBLISH_WORDS, type SiteWords } from '@/lib/site-refusal';
import type { SlotFieldDefinition } from '@/schemas/slot-fields';

type PublishCheckField = Pick<SlotFieldDefinition, 'ref'>;

interface PublishCheckSlot {
  id: string;
  values: Record<string, unknown>;
}

export type PublishCheck =
  /** No slots at all. */
  | { kind: 'no_slots' }
  /** No fields, so every slot would show as "Untitled slot". */
  | { kind: 'no_fields' }
  /** No slot has a value in any field. `slotId` is the first slot. */
  | { kind: 'all_blank'; slotId: string; slotCount: number };

/** The first problem with the slots, or null when there is none. */
export function checkBeforePublish({
  fields,
  slots,
}: {
  fields: readonly PublishCheckField[];
  slots: readonly PublishCheckSlot[];
}): PublishCheck | null {
  const first = slots[0];
  if (!first) return { kind: 'no_slots' };
  if (fields.length === 0) return { kind: 'no_fields' };
  if (slots.every((s) => fields.every((f) => isBlankSlotValue(s.values[f.ref])))) {
    return { kind: 'all_blank', slotId: first.id, slotCount: slots.length };
  }
  return null;
}

/** The words the check's panel shows: `fix` is its first button, `secondary` its other one. */
export interface PublishCheckCopy {
  title: string;
  text: string;
  fix: string | null;
  secondary: string;
}

/** The panel's words for `check`, in the organizer's language. */
export function publishCheckCopy(
  check: PublishCheck,
  t: Translator<'organizer.signup.check'>,
): PublishCheckCopy {
  const title = t('title');
  const secondary = t('notNow');
  switch (check.kind) {
    case 'no_slots':
      return { title, text: t('noSlots'), fix: t('addSlot'), secondary };
    case 'no_fields':
      return { title, text: t('noFields'), fix: null, secondary };
    case 'all_blank':
      return {
        title,
        text: t('allBlank', { count: check.slotCount }),
        fix: t('fillIn'),
        secondary,
      };
  }
}

/** A refusal of a publish or a reopen by the site's own rule, in the site's words. */
export interface SitePublishRefusal {
  title: string;
  body: string;
  /** The link to where the organizer can put it right, when the rule gave one and it has words. */
  link: { href: string; label: string } | null;
  /** The panel's other button; null for ours. */
  dismiss: string | null;
}

/**
 * What the web app says when the site's own rule (`src/site/publish-rule.ts`)
 * refused a publish or a reopen: the site's words for its reason, from `words`
 * (`sitePublishWords`), filled in with the refusal's `details.values`. Null
 * for any other refusal, and for one the site gave no `title` and `body`, for
 * which the screen says its general line. Never the refusal's `message`,
 * which is English for API callers.
 */
export function sitePublishRefusal(
  words: SiteWords | undefined,
  details: { reason?: unknown; values?: unknown; href?: unknown } | undefined,
): SitePublishRefusal | null {
  if (!words) return null;
  // Each of a reason's words is read as any refusal's line is, one level down.
  const say = (key: (typeof SITE_PUBLISH_WORDS)[number]) => {
    const under: SiteWords = Object.assign(
      (name: string, values?: Record<string, string | number>) => words(`${name}.${key}`, values),
      { has: (name: string) => words.has(`${name}.${key}`) },
    );
    return siteRefusal(under, details)?.line ?? null;
  };
  const title = say('title');
  const body = say('body');
  if (title === null || body === null) return null;
  const label = say('action');
  const href = details?.href;
  return {
    title,
    body,
    link: label !== null && typeof href === 'string' ? { href, label } : null,
    dismiss: say('dismiss'),
  };
}

/** `refusal` as Publish's panel shows it, with `t`'s Not now where the site has no words for it. */
export function sitePublishAnswer(
  { title, body, link, dismiss }: SitePublishRefusal,
  t: Translator<'organizer.signup.check'>,
): PublishCheckAnswer {
  return {
    check: { kind: 'site' },
    copy: { title, text: body, fix: link?.label ?? null, secondary: dismiss ?? t('notNow') },
    target: null,
    ...(link ? { href: link.href } : {}),
  };
}

/**
 * What Publish answers with when its check finds something, or the site's own
 * rule refuses it (`check.kind` `site`): the problem, the words its panel
 * shows, and where its fix goes, all worked out on the server.
 */
export interface PublishCheckAnswer {
  check: PublishCheck | { kind: 'site' };
  copy: PublishCheckCopy;
  target: PublishCheckTarget | null;
  /** The page its fix is a link to, for a site's refusal that gives one. */
  href?: string;
}

interface PublishCheckTarget {
  slotId: string | null;
}

/**
 * Where the check's fix goes: the slot whose editor it opens, with focus in
 * its first field (null: add one and open that). Null when there's no fix,
 * as for a signup with no fields.
 */
export function publishCheckTarget(check: PublishCheck): PublishCheckTarget | null {
  switch (check.kind) {
    case 'no_slots':
      return { slotId: null };
    case 'no_fields':
      return null;
    case 'all_blank':
      return { slotId: check.slotId };
  }
}
