import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { Banner } from '@/components/banner';
import { getDb } from '@/db/client';
import { ClientMessages } from '@/i18n/ClientMessages';
import { getServerTranslator } from '@/i18n/server';
import { messagesFor } from '@/i18n/translator';
import { siteErrorNamespaces } from '@/i18n/site-words';
import { localeOfSignup } from '@/i18n/locale';
import {
  ACTIVE_COMMITMENT_STATUSES,
  cancelledCommitmentState,
  editLimitsForCommitment,
  getOwnCommitment,
} from '@/services/commitments';
import { heldNextPath } from '@/lib/held-next';
import { commitmentEditPath, commitmentEditUrl } from '@/lib/links';
import { publicSignupPath } from '@/lib/participant-paths';
import { editPageExtrasFor } from '@/lib/site-edit-page';
import { editTokenFor } from '@/lib/token';
import { recordEditLinkFollowed, trackAfterResponse } from '@/lib/view-tracker';
import { cancelledPage } from '../../cancelled-message';
import { EDIT_FORM_NAMESPACES } from '../../client-namespaces';
import { ReloadWhenRestored } from '../../reload-when-restored';
import { rememberedSignUps } from '../../remembered-sign-ups';
import { requestedSignupLocale } from '../../signup-locale';
import { SignupStateMessage } from '../../state-message';
import EditForm from './edit-form';

/**
 * The tab's title, in the language of the signup the path names: the read
 * the not-found pages make on every request under this one, so it costs no
 * statement. The page itself goes by the signup its token opens, which is
 * the same one whenever the page shows it (a wrong slug is redirected).
 */
export async function generateMetadata(): Promise<Metadata> {
  const t = getServerTranslator(await requestedSignupLocale(), 'participant.editPage');
  return { title: t('title') };
}

type PageParams = {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ token?: string }>;
};

export default async function CommitmentEditPage({ params, searchParams }: PageParams) {
  const { slug, id } = await params;
  const { token } = await searchParams;
  // A missing token, a wrong one and a deleted sign-up all get the same page
  // (./not-found.tsx), so a guessed id can't confirm a sign-up exists.
  if (!token) notFound();
  const result = await getOwnCommitment(getDb(), id, token);
  if (!result.ok) notFound();
  const c = result.value;

  // The slug is decoration, since the token alone identifies the sign-up, so
  // a wrong one would point the back link at an unrelated signup. Send them
  // to the right address instead, as the unsubscribe page does.
  if (slug !== c.signupSlug) {
    redirect(commitmentEditPath(c.signupSlug, c.id, token));
  }
  // The signup's language, from the row the token was checked against: the
  // page's words, the slot's dates and times, and the form's text.
  const locale = localeOfSignup(c.signupLocale);

  // Recorded for a cancelled sign-up too: the link was still followed.
  await trackAfterResponse(recordEditLinkFollowed, {
    signupId: c.signupId,
    workspaceId: c.workspaceId,
    commitmentId: c.id,
    participantId: c.participantId,
  });

  // The link in the confirmation email never changes, so people follow it
  // after a cancel too. The token shows the sign-up is theirs, so there is
  // nothing to hide, and the form would only fail: a save is refused and a
  // cancel changes nothing.
  if (c.status === 'cancelled') {
    const state = await cancelledCommitmentState(getDb(), c, locale);
    const t = getServerTranslator(locale, 'participant.cancelledPage');
    if (state.movedTo !== null) {
      // Its token is derived from its id, as the reminder email's is. Only
      // the holder of this link could have made the move, so linking them to
      // the sign-up it made gives nothing away.
      return (
        <SignupStateMessage
          locale={locale}
          {...cancelledPage(t).moved}
          action={{
            label: t('moved.link'),
            href: commitmentEditUrl(slug, state.movedTo, editTokenFor(state.movedTo)),
          }}
        />
      );
    }
    const extras = await editPageExtrasFor(c, token, locale);
    return (
      <SignupStateMessage
        locale={locale}
        {...(state.removed ? cancelledPage(t).removed : cancelledPage(t, state)[state.slot])}
        detail={state.slotName}
        note={extras?.cancelled}
        action={{ label: t('back'), href: publicSignupPath(slug) }}
      />
    );
  }
  // `no_show`, which nothing writes yet: the form can't act on it and no
  // message here fits, so it gets the not-found page.
  if (!ACTIVE_COMMITMENT_STATUSES.includes(c.status)) notFound();

  const [{ maxQuantity, closed, slotName }, remembered, extras] = await Promise.all([
    editLimitsForCommitment(getDb(), c, locale),
    rememberedSignUps({ id: c.signupId, slug }),
    editPageExtrasFor(c, token, locale),
  ]);
  // Every sign-up this browser has on the slot, this one included, numbered
  // in the order they were made: the signup's page opens only the newest.
  const others = remembered.filter((o) => o.slotId === c.slotId && o.id !== c.id);
  const onSlot = [...others.map((o) => o.position), c.position].sort((a, b) => a - b);
  const numberOf = (position: number) => onSlot.indexOf(position) + 1;
  // Held until the site confirms it, or lets it go: the person can change
  // their name and notes, and cancel, but not how many spots they asked for.
  const held = c.status === 'tentative';
  const lockQuantity = held || extras?.lockQuantity === true;
  // Where it goes on, on a site with a page of its own for that.
  const next = held ? heldNextPath({ slug, commitmentId: c.id, editToken: token }) : null;
  const t = getServerTranslator(locale, 'participant.editPage');

  return (
    <main lang={locale} className="container-tight flex min-h-[100svh] flex-col gap-6 py-8">
      {next ? <ReloadWhenRestored /> : null}
      <header className="space-y-1">
        <a href={publicSignupPath(slug)} className="text-sm text-ink-muted hover:underline">
          {t('back')}
        </a>
        <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
        {/* Which slot this is, as the cancelled page and the emails name it,
            for someone with more than one sign-up or no email to check. */}
        {slotName ? <p className="text-balance text-sm font-medium">{slotName}</p> : null}
        <p className="text-sm text-ink-muted">
          {c.participantEmail
            ? t('editingAsWithEmail', { name: c.participantName, email: c.participantEmail })
            : t('editingAs', { name: c.participantName })}
        </p>
      </header>
      {others.length > 0 ? (
        <section className="space-y-1 text-sm">
          <p className="text-ink-muted">
            {t('others.intro', { total: onSlot.length, number: numberOf(c.position) })}
          </p>
          <ul>
            {others.map((o) => (
              <li key={o.id}>
                {/* A plain <a>, as the way back is: a full load, so the form
                    starts again from the sign-up it opens. */}
                <a
                  href={o.editUrl}
                  className="block w-fit max-w-full break-words py-3 font-medium text-brand hover:underline sm:py-0"
                >
                  {t('others.link', {
                    number: numberOf(o.position),
                    name: o.participantName,
                    spots: o.quantity,
                  })}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {/* The organizer closed the signup or the slot, or its time has come.
          The form still works for everything but taking more spots. A held
          sign-up can't give spots back either, so its notice stands alone,
          and neither can one whose quantity the site has locked, which gets no
          Closed notice. A site's own words about a hold replace ours. */}
      {extras?.above}
      {held ? (
        extras?.above ? null : (
          <Banner
            kind="held"
            title={t('heldBanner.title')}
            body={t('heldBanner.body')}
            link={next ? { href: next, label: t('heldBanner.finish') } : undefined}
          />
        )
      ) : closed && !lockQuantity ? (
        <Banner kind="closed" title={t('closedBanner.title')} body={t('closedBanner.body')} />
      ) : null}
      {/* The form's text, which it reads in the browser, in the page's language. */}
      <ClientMessages
        locale={locale}
        messages={messagesFor(locale, [
          ...EDIT_FORM_NAMESPACES,
          ...siteErrorNamespaces('participant'),
        ])}
      >
        <EditForm
          commitmentId={c.id}
          token={token}
          initialName={c.participantName}
          initialNotes={c.notes}
          initialQuantity={c.quantity}
          maxQuantity={maxQuantity}
          lockQuantity={lockQuantity}
          beforeCancel={
            // Beside the Cancel button, or under it on a phone. Made here, so
            // the browser's form carries none of it on a site without one.
            extras?.beforeCancel ? (
              <div
                id="before-cancel"
                className="min-w-0 basis-full break-words text-sm text-ink-muted sm:flex-1 sm:basis-48"
              >
                {extras.beforeCancel}
              </div>
            ) : undefined
          }
          cancelLabel={extras?.cancelLabel}
        />
      </ClientMessages>
      {extras?.below}
    </main>
  );
}
