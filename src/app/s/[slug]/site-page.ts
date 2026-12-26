import type { ReactNode } from 'react';
import { getDb } from '@/db/client';
import type { CatalogLocale } from '@/i18n/config';
import type { Namespace } from '@/i18n/translator';
import { log } from '@/lib/log';
import { orNull } from '@/lib/or-null';
import type { SignupWithSlots } from '@/services/signups';
import type { SignupPage, SignupPageBar, SignupPageOpening } from '@/services/site-rules';
import { signupPage } from '@/site/signup-page';

/** A site's own lines for one signup's page, with what its `load` read, for `SignupView`. */
export interface SitePage {
  /** What `load` returned, for the sign-up sheet's lines. */
  data: unknown;
  /** Null, here and in the two below, where the site has nothing to say. */
  underTitle: (locale: CatalogLocale, embed: boolean) => ReactNode;
  bar: (commitmentId: string, locale: CatalogLocale) => SignupPageBar | null;
  onSlot: (slotId: string, locale: CatalogLocale, embed: boolean) => ReactNode;
  /** Whether the site needs an email on this slot, on top of the signup's own setting. */
  needsEmail: (slotId: string) => boolean;
  messages: readonly Namespace[];
}

/**
 * What a site's own lines on a signup's page show, or null: OpenSignup has
 * none, and with `signupPage` null nothing is read. Asked by the signup's
 * page, the organizer's preview and the embed. The lines are extras, so the
 * page does without them when reading for them fails, and anyone can still
 * sign up: the site's rule in `new-sign-up.ts` still decides who may.
 */
export async function loadSitePage(
  signup: SignupWithSlots & { committedBySlot?: unknown; heldBySlot?: unknown },
  own: SignupPageOpening['own'] = [],
): Promise<SitePage | null> {
  if (!signupPage) return null;
  // The row alone: the public page's counts beside it aren't part of it.
  const { slots, fields, committedBySlot: _taken, heldBySlot: _held, ...row } = signup;
  try {
    return await withData(signupPage, { signup: row, fields, slots, own, now: new Date() });
  } catch (err) {
    log.error({ err, signupId: signup.id }, "signup page: a site's own lines failed to load");
    return null;
  }
}

/**
 * A function of its own for `Data`, which only a site knows: here it is the
 * type its file gives it, so OpenSignup's code compiles in its copy too.
 */
async function withData<Data>(
  site: SignupPage<Data>,
  opening: SignupPageOpening,
): Promise<SitePage> {
  const data = await site.load(getDb(), opening);
  return {
    data,
    underTitle: (locale, embed) => orNull(site.underTitle?.(data, locale, embed)),
    bar: (commitmentId, locale) => site.bar?.(data, commitmentId, locale) ?? null,
    onSlot: (slotId, locale, embed) => orNull(site.onSlot?.(data, slotId, locale, embed)),
    needsEmail: (slotId) => site.needsEmail?.(data, slotId) === true,
    messages: site.messages ?? [],
  };
}
