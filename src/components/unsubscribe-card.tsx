import type { ReactNode } from 'react';
import { FormError } from '@/components/ui/form-error';
import type { CatalogLocale } from '@/i18n/config';

/**
 * The card an email's unsubscribe link opens on: a participant's reminders
 * (`/s/[slug]/unsubscribe`), and any page a site adds for the links in emails
 * of its own (see `src/jobs/extensions/README.md`). An incomplete or invalid
 * link shows `SignupStateMessage` instead.
 *
 * `locale` is the language the card is in, read from the row the link's
 * token opened, which marks it with `lang`: the page's root layout can't know
 * it, since it reads no row.
 */
export function UnsubscribeCard({
  locale,
  title,
  error,
  children,
}: {
  locale: CatalogLocale;
  title: string;
  /** Why the last try failed, already in the card's language. */
  error?: string | undefined;
  children: ReactNode;
}) {
  return (
    <main
      lang={locale}
      className="container-tight flex min-h-[100svh] flex-col justify-center gap-4 py-8"
    >
      <div className="space-y-4 rounded-xl border border-surface-sunk bg-white p-6">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {error ? <FormError>{error}</FormError> : null}
        {children}
      </div>
    </main>
  );
}
