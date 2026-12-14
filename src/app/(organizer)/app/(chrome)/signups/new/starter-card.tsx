import { CalendarDays, CircleCheck } from 'lucide-react';
import type { CatalogLocale } from '@/i18n/config';
import type { Translator } from '@/i18n/translator';
import { REFUSAL_KEYS } from '@/lib/copy-refusal';
import { NEW_SIGNUP_PATH } from '@/lib/organizer-paths';
import type { SignupStarter } from '@/lib/signup-starters';
import { formatSlotDate } from '@/lib/slot-label';
import type { StarterPreview } from '@/lib/starter-preview';
import { AsyncSubmitButton } from '@/components/ui/async-submit-button';
import { FormError } from '@/components/ui/form-error';
import { createFromStarterAction } from './actions';

/** The query's keys an earlier refusal of Make my copy wrote (`copyRefusalPath`). */
const REFUSAL_QUERY_KEYS: ReadonlySet<string> = new Set(REFUSAL_KEYS);

/** The page's query, as one string, without the keys `leave` names or an earlier refusal's. */
function queryWithout(
  query: Record<string, string | string[] | undefined>,
  leave: readonly string[],
): string {
  const kept = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (REFUSAL_QUERY_KEYS.has(key) || leave.includes(key)) continue;
    for (const one of typeof value === 'string' ? [value] : (value ?? [])) kept.append(key, one);
  }
  return kept.toString();
}

/**
 * The card for a site's example (`SignupStarter`), written for someone who
 * may never have seen the app, and who may have just made their account by
 * following a link to it: who they're signed in as, which example they're
 * about to copy and what they'll do with the copy. Make my copy makes a draft
 * of their own from it (`createFromStarterAction`); a link goes to New signup
 * as it always is, the rest of the query kept. Beside it, or below on a phone,
 * the copy as it will start (`starterPreview`): its slots in their groups,
 * with the dates the copy will have, the first of them named above it so
 * nobody takes them for their own, and nobody signed up. A phone, where the
 * preview pushes the button off the screen, gets Make my copy again below it.
 * Nothing is made until it is pressed. The example's own words are in its
 * language, which may not be the organizer's; the card's are in theirs.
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
  const action = createFromStarterAction.bind(null, starter.key, queryWithout(query, []));
  const firstDate = formatSlotDate(preview.firstDate, locale);
  const make = (className: string) => (
    <AsyncSubmitButton
      loadingLabel={t('making')}
      className={`rounded-lg bg-brand px-6 py-2.5 font-medium text-white transition hover:bg-brand-hover disabled:cursor-not-allowed disabled:brightness-90 ${className}`}
    >
      {t('make')}
    </AsyncSubmitButton>
  );
  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-14">
      <div className="space-y-6 lg:sticky lg:top-8 lg:self-start">
        <div className="space-y-2">
          <p className="flex items-center gap-1.5 text-sm text-ink-muted">
            <CircleCheck size={16} aria-hidden="true" className="shrink-0 text-success" />
            <span className="min-w-0 truncate">{t('signedIn', { email })}</span>
          </p>
          <h1 className="text-pretty text-2xl font-semibold tracking-tight">
            {t.rich('heading', {
              title: starter.title,
              example: (chunks) => <span lang={starter.locale}>{chunks}</span>,
            })}
          </h1>
          <p className="text-pretty text-ink-muted">{t('intro')}</p>
        </div>
        {refusal ? <FormError>{refusal}</FormError> : null}
        <form
          action={action}
          className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-6 sm:gap-y-3"
        >
          {make('w-full sm:w-auto')}
          <a
            href={scratch ? `${NEW_SIGNUP_PATH}?${scratch}` : NEW_SIGNUP_PATH}
            className="text-center text-sm text-ink-muted underline decoration-ink-soft/40 underline-offset-4 transition hover:text-ink hover:decoration-ink"
          >
            {t('scratch')}
          </a>
        </form>
      </div>

      <section aria-labelledby="starter-preview" className="space-y-3">
        <div className="space-y-1">
          <h2 id="starter-preview" className="text-base font-semibold text-ink">
            {t('preview.caption')}
          </h2>
          {firstDate ? (
            <p className="flex items-start gap-1.5 text-sm text-ink-muted">
              <CalendarDays size={16} aria-hidden="true" className="mt-0.5 shrink-0" />
              <span>{t('preview.dates', { date: firstDate })}</span>
            </p>
          ) : null}
        </div>
        <div
          lang={starter.locale}
          className="space-y-5 rounded-xl border border-surface-sunk bg-white px-4 py-4 shadow-card sm:px-7 sm:py-6"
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
        <form action={action} className="pt-3 lg:hidden">
          {make('w-full')}
        </form>
      </section>
    </div>
  );
}
