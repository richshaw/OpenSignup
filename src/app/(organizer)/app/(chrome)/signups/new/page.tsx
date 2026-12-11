import type { Metadata } from 'next';
import { getOrganizerSession, requireOrganizerSession, toActor } from '@/auth/session';
import { ClientMessages } from '@/i18n/ClientMessages';
import { localeOfOrganizer } from '@/i18n/locale';
import { getServerTranslator } from '@/i18n/server';
import { messagesFor } from '@/i18n/translator';
import { inviteRef } from '@/lib/landing-cta';
import { trackOrganizerView } from '@/lib/view-tracker';
import { getEnv, magicComposeEnabled } from '@/lib/env';
import { copyRefusal } from '@/lib/copy-refusal';
import { todayUtc } from '@/lib/shift-dates';
import { findStarter } from '@/lib/signup-starters';
import { starterPreview } from '@/lib/starter-preview';
import { MAGIC_COMPOSE_NAMESPACES } from '@/components/magic-compose/client-namespaces';
import { MagicComposeRoot } from '@/components/magic-compose/MagicComposeRoot';
import { FormError } from '@/components/ui/form-error';
import { DESCRIPTION_MAX_LENGTH, TITLE_MAX_LENGTH } from '@/schemas/signups';
import { NewSignupForm } from './NewSignupForm';
import { StarterCard } from './starter-card';

export async function generateMetadata(): Promise<Metadata> {
  const locale = localeOfOrganizer(await getOrganizerSession());
  return { title: getServerTranslator(locale, 'organizer.newSignup')('title') };
}

type PageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** The most slots an example's preview lists; it counts the rest. */
const PREVIEW_SLOTS = 8;

/** A box's starting text, from Magic Compose's "fill in by hand" links (see `handFillHref`). */
function carried(value: unknown, max: number): string | undefined {
  return typeof value === 'string' ? value.slice(0, max) : undefined;
}

export default async function NewSignupPage({ searchParams }: PageProps) {
  const session = await requireOrganizerSession();

  const locale = localeOfOrganizer(session);
  const query = await searchParams;
  const { manual, title, description } = query;
  // A link to a site's example (`?starter=<key>`) shows its card in place of
  // the page's first screen. A key the site has no starter for, or none,
  // shows the page as it always is.
  const starter = findStarter(query.starter);
  const useMagic = magicComposeEnabled() && manual !== '1';

  if (session.defaultWorkspaceId) {
    const workspaceId = session.defaultWorkspaceId;
    // The home page's ref, carried here on Start a signup and through
    // sign-in in `callbackUrl`: only a value on the closed list, else none.
    const ref = inviteRef(query.ref);
    await trackOrganizerView({
      actor: toActor(session),
      signupId: null,
      workspaceId,
      eventType: 'signup.draft_started',
      payload: {
        ...(starter
          ? { mode: 'starter', starter: starter.key }
          : { mode: useMagic ? 'magic' : 'manual' }),
        ...(ref ? { ref } : {}),
      },
    });
  }

  // Why Make my copy was refused, if it was (`copyRefusalPath`). A starter's
  // copy has no boxes, so the refusal is never about one.
  const refusal = copyRefusal(getServerTranslator(locale, 'organizer.errors'), query)?.text ?? null;
  if (starter) {
    return (
      <StarterCard
        starter={starter}
        // Today as Make my copy reckons it (`createFromStarter`), so the
        // preview's dates are the ones the copy gets.
        preview={starterPreview(starter, todayUtc(), PREVIEW_SLOTS)}
        email={session.email}
        query={query}
        locale={locale}
        t={getServerTranslator(locale, 'organizer.starter')}
        refusal={refusal}
      />
    );
  }

  // A refusal with no card to show it on: the site took the example away
  // between showing its card and Make my copy (`not_found`). It goes above
  // the page's first screen, so the press doesn't seem to have done nothing.
  // Magic Compose is all client components, so its words reach it as
  // messages; the form's few reach it as props, worded here.
  if (useMagic) {
    return (
      <>
        {refusal ? (
          <div className="mx-auto mt-6 max-w-[760px]">
            <FormError>{refusal}</FormError>
          </div>
        ) : null}
        <ClientMessages locale={locale} messages={messagesFor(locale, MAGIC_COMPOSE_NAMESPACES)}>
          <MagicComposeRoot llmTimeoutMs={getEnv().LLM_TIMEOUT_MS} />
        </ClientMessages>
      </>
    );
  }

  const t = getServerTranslator(locale, 'organizer.newSignup');
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
        <p className="text-sm text-ink-muted">{t('intro')}</p>
      </div>
      {refusal ? <FormError>{refusal}</FormError> : null}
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
