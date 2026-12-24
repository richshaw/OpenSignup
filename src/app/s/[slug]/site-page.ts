import { getDb } from '@/db/client';
import { log } from '@/lib/log';
import type { SignupWithSlots } from '@/services/signups';
import type { SignupPageOpening } from '@/services/site-rules';
import { signupPage } from '@/site/signup-page';

/** What the page read for a site's own lines (`signupPage.load`), for `SignupView`. */
export interface SitePageData {
  data: unknown;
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
): Promise<SitePageData | null> {
  if (!signupPage) return null;
  // The row alone: the public page's counts beside it aren't part of it.
  const { slots, fields, committedBySlot: _taken, heldBySlot: _held, ...row } = signup;
  try {
    const data = await signupPage.load(getDb(), {
      signup: row,
      fields,
      slots,
      own,
      now: new Date(),
    });
    return { data };
  } catch (err) {
    log.error({ err, signupId: signup.id }, "signup page: a site's own lines failed to load");
    return null;
  }
}
