import type { Metadata } from 'next';
import { getOrganizerSession, requireOrganizerSession, toActor } from '@/auth/session';
import { ClientMessages } from '@/i18n/ClientMessages';
import { localeOfOrganizer } from '@/i18n/locale';
import { getServerTranslator } from '@/i18n/server';
import { messagesFor } from '@/i18n/translator';
import { isSignupId } from '@/lib/ids';
import { inviteRef } from '@/lib/landing-cta';
import { trackOrganizerView } from '@/lib/view-tracker';
import { getEnv, magicComposeEnabled } from '@/lib/env';
import { MAGIC_COMPOSE_NAMESPACES } from '@/components/magic-compose/client-namespaces';
import { MagicComposeRoot } from '@/components/magic-compose/MagicComposeRoot';
import { DESCRIPTION_MAX_LENGTH, TITLE_MAX_LENGTH } from '@/schemas/signups';
import { NewSignupForm } from './NewSignupForm';

export async function generateMetadata(): Promise<Metadata> {
  const locale = localeOfOrganizer(await getOrganizerSession());
  return { title: getServerTranslator(locale, 'organizer.newSignup')('title') };
}

type PageProps = {
  searchParams: Promise<{
    manual?: string;
    title?: string;
    description?: string;
    /** Which of this site's own links led to the home page's Start a signup. */
    ref?: string | string[];
    /** The draft whose banner's "Change your description" link opened this page. */
    redraft?: string | string[];
  }>;
};

/** A box's starting text, from Magic Compose's "fill in by hand" links (see `handFillHref`). */
function carried(value: unknown, max: number): string | undefined {
  return typeof value === 'string' ? value.slice(0, max) : undefined;
}

export default async function NewSignupPage({ searchParams }: PageProps) {
  const session = await requireOrganizerSession();

  const locale = localeOfOrganizer(session);
  const { manual, title, description, ref: rawRef, redraft } = await searchParams;
  const useMagic = magicComposeEnabled() && manual !== '1';
  // A second try at that draft, to replace it: only a well-formed id, and only
  // for Magic Compose, which the form ignores it for.
  const replaces = useMagic && isSignupId(redraft) ? redraft : undefined;

  if (session.defaultWorkspaceId) {
    const workspaceId = session.defaultWorkspaceId;
    // The home page's ref, carried here on Start a signup and through
    // sign-in in `callbackUrl`: only a value on the closed list, else none.
    const ref = inviteRef(rawRef);
    await trackOrganizerView({
      actor: toActor(session),
      signupId: null,
      workspaceId,
      eventType: 'signup.draft_started',
      payload: {
        mode: useMagic ? 'magic' : 'manual',
        ...(ref ? { ref } : {}),
        ...(replaces ? { redraft: true } : {}),
      },
    });
  }

  // Magic Compose is all client components, so its words reach it as
  // messages; the form's few reach it as props, worded here.
  if (useMagic) {
    return (
      <ClientMessages locale={locale} messages={messagesFor(locale, MAGIC_COMPOSE_NAMESPACES)}>
        <MagicComposeRoot
          llmTimeoutMs={getEnv().LLM_TIMEOUT_MS}
          {...(replaces ? { replaces } : {})}
        />
      </ClientMessages>
    );
  }

  const t = getServerTranslator(locale, 'organizer.newSignup');
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
        <p className="text-sm text-ink-muted">{t('intro')}</p>
      </div>
      <NewSignupForm
        title={carried(title, TITLE_MAX_LENGTH)}
        description={carried(description, DESCRIPTION_MAX_LENGTH)}
        text={{
          title: t('titleLabel'),
          titlePlaceholder: t('titlePlaceholder'),
          description: t('descriptionLabel'),
          descriptionPlaceholder: t('descriptionPlaceholder'),
          cancel: t('cancel'),
          creating: t('creating'),
          create: t('create'),
        }}
      />
    </div>
  );
}
