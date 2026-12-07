import { CircleCheck } from 'lucide-react';
import type { CatalogLocale } from '@/i18n/config';
import type { Translator } from '@/i18n/translator';
import type { CopyRefusalQuery } from '@/lib/copy-refusal';
import type { SignupStarter } from '@/lib/signup-starters';
import type { StarterPreview } from '@/lib/starter-preview';
import { Banner } from '@/components/banner';
import { AsyncSubmitButton } from '@/components/ui/async-submit-button';
import { FormError } from '@/components/ui/form-error';
import { createFromStarterAction } from './actions';

/** The query's keys that say why Make my copy was refused (`copyRefusalPath`). */
const REFUSAL_KEYS = new Set<string>([
  'copyError',
  'copyReason',
  'copyWait',
] satisfies (keyof CopyRefusalQuery)[]);

/** The page's query, as one string, without the keys `leave` names or an earlier refusal's. */
function queryWithout(
  query: Record<string, string | string[] | undefined>,
  leave: readonly string[],
): string {
  const kept = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (REFUSAL_KEYS.has(key) || leave.includes(key)) continue;
    for (const one of typeof value === 'string' ? [value] : (value ?? [])) kept.append(key, one);
  }
  return kept.toString();
}

/**
 * The card for a site's example (`SignupStarter`), written for someone who
 * may never have seen the app, and who may have just made their account by
 * following a link to it: who they're signed in as, which example they're
 * about to copy, that its dates are placeholders, and what happens after.
 * Make my copy makes a draft of their own from it (`createFromStarterAction`);
 * a link goes to New signup as it always is, the rest of the query kept.
 * Beside it, or below on a phone, the copy as it will start
 * (`starterPreview`): its slots in their groups, with the dates the copy will
 * have and nobody signed up. Nothing is made until Make my copy is pressed.
 * The example's own words are in its language, which may not be the
 * organizer's; the card's are in theirs.
 */
export function StarterCard({
  starter,
  preview,
  email,
  query,
  locale,
  t,
  refusal,
}: {
  starter: SignupStarter;
  preview: StarterPreview;
  /** The address the organizer is signed in with. */
  email: string;
  query: Record<string, string | string[] | undefined>;
  /** The organizer's language, which the card's own words are in. */
  locale: CatalogLocale;
  t: Translator<'organizer.starter'>;
  refusal: string | null;
}) {
  const scratch = queryWithout(query, ['starter']);
  const dated = starter.fields.some((field) => field.fieldType === 'date');
  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-14">
      <div className="space-y-6 lg:sticky lg:top-8 lg:self-start">
        <div className="space-y-2">
          <p className="flex items-center gap-1.5 text-sm text-ink-muted">
            <CircleCheck size={16} aria-hidden="true" className="shrink-0 text-success" />
            <span className="min-w-0 truncate">{t('signedIn', { email })}</span>
          </p>
          <h1 className="text-balance text-2xl font-semibold tracking-tight">
            {t.rich('heading', {
              title: starter.title,
              example: (chunks) => <span lang={starter.locale}>{chunks}</span>,
            })}
          </h1>
          <p className="text-ink-muted">{t('intro')}</p>
        </div>
        {dated ? (
          <Banner
            kind="aiDraft"
            live={false}
            title={t('dates.title')}
            body={t('dates.body', { moved: preview.datesMoved ? 'yes' : 'no' })}
          />
        ) : null}
        {refusal ? <FormError>{refusal}</FormError> : null}
        <form
          action={createFromStarterAction.bind(null, starter.key, queryWithout(query, []))}
          className="flex flex-col gap-4 sm:flex-row sm:items-center"
        >
          <AsyncSubmitButton
            loadingLabel={t('making')}
            className="w-full rounded-lg bg-brand px-6 py-2.5 font-medium text-white transition hover:bg-brand-hover disabled:cursor-not-allowed disabled:brightness-90 sm:w-auto"
          >
            {t('make')}
          </AsyncSubmitButton>
          <a
            href={scratch ? `/app/signups/new?${scratch}` : '/app/signups/new'}
            className="text-center text-sm text-ink-muted underline decoration-ink-soft/40 underline-offset-4 transition hover:text-ink hover:decoration-ink"
          >
            {t('scratch')}
          </a>
        </form>
        <div className="border-t border-surface-sunk pt-5">
          <h2 className="text-sm font-semibold text-ink">{t('next.title')}</h2>
          <p className="mt-1 text-sm text-ink-muted">{t('next.body')}</p>
        </div>
      </div>

      <section aria-labelledby="starter-preview">
        <p id="starter-preview" className="mb-2 text-sm text-ink-muted">
          {t('preview.caption')}
        </p>
        <div
          lang={starter.locale}
          className="space-y-5 rounded-xl border border-surface-sunk bg-white px-5 py-5 shadow-card sm:px-7 sm:py-6"
        >
          <div>
            <h3 className="text-xl font-semibold tracking-tight">{starter.title}</h3>
            {starter.description ? (
              <p className="mt-1.5 text-sm text-ink-muted">{starter.description}</p>
            ) : null}
          </div>
          {preview.groups.map((group, index) => (
            <div key={group.label ?? `group-${index}`}>
              {group.label ? <h4 className="mb-2 text-base font-semibold">{group.label}</h4> : null}
              <ul className="divide-y divide-surface-sunk rounded-lg border border-surface-sunk">
                {group.slots.map((slot, slotIndex) => (
                  <li
                    key={slotIndex}
                    className="flex items-baseline justify-between gap-3 px-3.5 py-2.5"
                  >
                    <span className="min-w-0">
                      {slot.title ? (
                        <span className="mr-2 text-sm font-semibold text-ink">{slot.title}</span>
                      ) : null}
                      <span className="text-xs text-ink-muted">{slot.details.join(' · ')}</span>
                    </span>
                    <span lang={locale} className="shrink-0 text-xs tabular-nums text-ink-soft">
                      {slot.capacity === null
                        ? t('preview.noLimit')
                        : t('preview.spots', { count: slot.capacity })}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {preview.hidden > 0 ? (
            <p lang={locale} className="text-sm text-ink-muted">
              {t('preview.more', { count: preview.hidden })}
            </p>
          ) : null}
        </div>
      </section>
    </div>
  );
}
