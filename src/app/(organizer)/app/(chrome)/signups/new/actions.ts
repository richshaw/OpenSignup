'use server';

import { redirect } from 'next/navigation';
import { getDb } from '@/db/client';
import { requireOrganizerSession, toActor } from '@/auth/session';
import { localeOfOrganizer } from '@/i18n/locale';
import { getServerTranslator } from '@/i18n/server';
import { copyRefusalPath } from '@/lib/copy-refusal';
import { refusalAsResult } from '@/lib/errors';
import { waitMinutes } from '@/lib/format-duration';
import { refusalText } from '@/lib/organizer-errors';
import { requireWorkspaceWrite } from '@/lib/policy';
import { chargeRateLimit, RateLimits } from '@/lib/rate-limit';
import { createSignup } from '@/services/signups';
import { createFromStarter } from '@/services/starters';
import { lfLineBreaks } from './line-breaks';
import { DASHBOARD_PATH, NEW_SIGNUP_PATH, signupTabPath } from '@/lib/organizer-paths';

/**
 * Why the form was refused, in the organizer's language, with what was typed
 * in each box, so the form can put it back. Null before the first submit.
 */
export type NewSignupFormState = { error: string; title: string; description: string } | null;

/**
 * The manual "New signup" form. Charges the same per-organizer create quota
 * `POST /api/signups` and the MCP `create_signup` tool do, so the form is not
 * an uncapped way round it. On success it goes to the new signup's Build
 * page. Refused (over the limit, or the server's checks), it answers why with
 * the title and description as typed, rather than a fresh page that would
 * lose them: the browser can't check a title's length after trimming, so a
 * refusal it let through is not the organizer's fault. The refusal is worded
 * from the catalog by its code and reason (`refusalText`), never with the
 * service's English `message`. The signup starts in the organizer's language
 * (`newSignupLocale`): there's no language choice on the form, and the
 * Settings tab changes it.
 */
export async function createSignupAction(
  _previous: NewSignupFormState,
  formData: FormData,
): Promise<NewSignupFormState> {
  const s = await requireOrganizerSession();
  if (!s.defaultWorkspaceId) redirect(DASHBOARD_PATH);
  const title = String(formData.get('title') ?? '');
  const description = lfLineBreaks(String(formData.get('description') ?? ''));
  const db = getDb();
  const actor = toActor(s);
  const t = getServerTranslator(localeOfOrganizer(s), 'organizer.errors');
  // Policy first, as POST /api/signups does: a refusal must not cost a create-quota unit.
  requireWorkspaceWrite(actor, s.defaultWorkspaceId);
  const retryAfter = await chargeRateLimit(db, RateLimits.signupCreatePerOrganizer, s.organizerId);
  if (retryAfter !== null) {
    const error = t('tooManySignups', { minutes: waitMinutes(retryAfter) });
    return { error, title, description };
  }
  const result = await createSignup(
    db,
    actor,
    s.defaultWorkspaceId,
    { title, description },
    { organizer: s },
  );
  if (!result.ok) return { error: refusalText(t, result.error), title, description };
  redirect(signupTabPath(result.value.id, 'build'));
}

/**
 * New signup's Make my copy, on the card for a site's example
 * (`?starter=<key>`): a draft of the organizer's own from the starter `key`
 * names, made only by this POST, never by opening the page
 * (`createFromStarter`: write access to their workspace, then the create
 * quota this page's form charges, then the create every new signup goes
 * through). On success it goes to the draft's Build tab with
 * `?exampleDraft=1`, which shows the notice that its dates and details are
 * the example's. Refused (the quota, a starter the site no longer has), it
 * comes back to New signup, the page's query (`query`, as the card had it)
 * kept, with the refusal's code (`copyRefusalPath`), which the card words, or,
 * once the site has no such starter, the page above its first screen. A
 * plain form, so it works before the page's script has loaded.
 */
export async function createFromStarterAction(key: string, query: string) {
  const session = await requireOrganizerSession();
  if (!session.defaultWorkspaceId) redirect(DASHBOARD_PATH);
  const workspaceId = session.defaultWorkspaceId;
  const result = await refusalAsResult(() =>
    createFromStarter(getDb(), toActor(session), workspaceId, key),
  );
  if (!result.ok) {
    // The query comes back from the browser, so it's read again rather than
    // trusted: whatever it holds stays in the query of this one page.
    redirect(copyRefusalPath(`${NEW_SIGNUP_PATH}?${new URLSearchParams(query)}`, result.error));
  }
  redirect(`${signupTabPath(result.value.id, 'build')}?exampleDraft=1`);
}
