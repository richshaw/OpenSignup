import type { Translator } from '@/i18n/translator';
import type { CopyRefusalQuery } from '@/lib/copy-refusal';
import type { SignupStarter } from '@/lib/signup-starters';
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
 * The card for a site's example (`SignupStarter`): its title, how many slots
 * and fields it has, and its fields' names, with Make my copy, which makes a
 * draft of the organizer's own from it (`createFromStarterAction`), and a
 * link to New signup as it always is, the rest of the query kept. Nothing is
 * made until Make my copy is pressed. The example's own words are in its
 * language, which may not be the organizer's.
 */
export function StarterCard({
  starter,
  query,
  t,
  refusal,
}: {
  starter: SignupStarter;
  query: Record<string, string | string[] | undefined>;
  t: Translator<'organizer.starter'>;
  refusal: string | null;
}) {
  const scratch = queryWithout(query, ['starter']);
  const dated = starter.fields.some((field) => field.fieldType === 'date');
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t('heading')}</h1>
        <p className="text-sm text-ink-muted">{t('intro')}</p>
        {dated ? <p className="mt-1 text-sm text-ink-muted">{t('dates')}</p> : null}
      </div>
      <section
        aria-labelledby="starter-title"
        className="space-y-4 rounded-xl border border-surface-sunk bg-white p-6"
      >
        <div>
          <h2 id="starter-title" lang={starter.locale} className="text-lg font-semibold">
            {starter.title}
          </h2>
          <p className="text-sm text-ink-muted">
            {t('summary', { slots: starter.slots.length, fields: starter.fields.length })}
          </p>
        </div>
        <div>
          <h3 id="starter-fields" className="mb-2 text-sm font-medium">
            {t('fields')}
          </h3>
          <ul
            aria-labelledby="starter-fields"
            lang={starter.locale}
            className="flex flex-wrap gap-2"
          >
            {starter.fields.map((field) => (
              <li key={field.ref} className="rounded-full bg-surface-sunk px-3 py-1 text-sm">
                {field.label}
              </li>
            ))}
          </ul>
        </div>
        {refusal ? <FormError>{refusal}</FormError> : null}
        <form
          action={createFromStarterAction.bind(null, starter.key, queryWithout(query, []))}
          className="flex flex-wrap items-center gap-3"
        >
          <AsyncSubmitButton
            loadingLabel={t('making')}
            className="rounded-lg bg-brand px-5 py-2 font-medium text-white transition hover:bg-brand-hover disabled:cursor-not-allowed disabled:brightness-90"
          >
            {t('make')}
          </AsyncSubmitButton>
          <a
            href={scratch ? `/app/signups/new?${scratch}` : '/app/signups/new'}
            className="rounded-lg px-4 py-2 text-sm text-ink-muted transition hover:text-ink"
          >
            {t('scratch')}
          </a>
        </form>
      </section>
    </div>
  );
}
