import { notFound } from 'next/navigation';
import { getOrganizerSession, toActor } from '@/auth/session';
import { getDb } from '@/db/client';
import type { CatalogLocale } from '@/i18n/config';
import { localeOfOrganizer } from '@/i18n/locale';
import { getServerTranslator } from '@/i18n/server';
import { ServiceException } from '@/lib/errors';
import { signupTabPath } from '@/lib/organizer-paths';
import { findDraftForOrganizer } from '@/services/signups';
import { signupLocaleForSlug } from './signup-locale';
import { SignupStateMessage } from './state-message';

/**
 * The draft's id when the signed-in organizer is a member of its workspace,
 * with the organizer app's language for them (`localeOfOrganizer`), so
 * its own organizer gets a note in their language and a way back to it; null
 * for everyone else, who sees the visitor message. Only the draft branch
 * asks, so an open signup's page never pays for this read.
 */
async function ownDraft(slug: string): Promise<{ id: string; locale: CatalogLocale } | null> {
  const session = await getOrganizerSession();
  const actor = toActor(session);
  if (!session || actor.kind !== 'organizer') return null;
  try {
    const found = await findDraftForOrganizer(getDb(), actor, slug);
    return found.ok ? { id: found.value.id, locale: localeOfOrganizer(session) } : null;
  } catch (e) {
    // Another workspace's draft: the guard refuses, and they're a visitor here.
    if (e instanceof ServiceException) return null;
    throw e;
  }
}

/**
 * What a signup's page and its printed sheet (`./print`) show when
 * `loadPublicSignup` didn't give them the signup: a draft's or an archived
 * signup's message, in the signup's language, or a draft's note to its own
 * organizer, in theirs. `received` is the status the load refused, from its
 * error. Deleted and never-existed both go to `./not-found.tsx`, which words
 * them the same, so the page never says which.
 *
 * `ownersNote: false` gives a draft's own organizer the visitor message too:
 * the embed (`./embed`) asks for that, since it's shown inside another
 * website, where the note's link into the organizer app couldn't open.
 */
export async function signupNotShownPage(
  slug: string,
  received: unknown,
  { ownersNote = true }: { ownersNote?: boolean } = {},
) {
  if (received !== 'draft' && received !== 'archived') notFound();
  // From the row the load cached, so it costs no statement.
  const locale = await signupLocaleForSlug(slug);
  const t = getServerTranslator(locale, 'participant.signupPage');
  if (received === 'archived') {
    return (
      <SignupStateMessage locale={locale} title={t('archived.title')} body={t('archived.body')} />
    );
  }
  const draft = ownersNote ? await ownDraft(slug) : null;
  if (draft) {
    // Its own organizer's note: organizer text, so in the organizer app's
    // language for them, and marked so. It quotes the title visitors see, in
    // the signup's language.
    const own = getServerTranslator(draft.locale, 'organizer.publicPage.ownDraft');
    return (
      <SignupStateMessage
        locale={draft.locale}
        title={own('title')}
        body={own('body', { title: t('draft.title') })}
        action={{ label: own('open'), href: signupTabPath(draft.id, 'build') }}
      />
    );
  }
  return <SignupStateMessage locale={locale} title={t('draft.title')} body={t('draft.body')} />;
}
