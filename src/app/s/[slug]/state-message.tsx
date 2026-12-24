import type { ReactNode } from 'react';
import { StateCard } from '@/components/state-card';
import type { CatalogLocale } from '@/i18n/config';

/**
 * The whole-page message a participant sees in place of a signup or their
 * sign-up: not published yet, archived, not found (`./not-found.tsx`,
 * `./c/[id]/not-found.tsx`), or cancelled or moved (`./c/[id]/page.tsx`). The
 * card is the shared `StateCard`; `note` is a line under the body, and `action` a
 * link under that.
 *
 * `locale` is the language the message is in: the signup's own, the
 * instance's for participants when there is no live signup to ask, or the
 * organizer app's for a draft's note to its own organizer. It marks the
 * message with `lang`.
 */
export function SignupStateMessage({
  locale,
  title,
  detail,
  body,
  note,
  action,
}: {
  locale: CatalogLocale;
  title: string;
  detail?: string;
  body: string;
  note?: ReactNode;
  action?: { label: string; href: string };
}) {
  return (
    <main
      lang={locale}
      className="flex min-h-[100svh] flex-col items-center justify-center px-6 py-12"
    >
      <StateCard
        title={title}
        body={body}
        className="container-tight"
        {...(detail ? { detail } : {})}
      >
        {note ? <div className="text-balance text-sm text-ink-muted">{note}</div> : null}
        {action ? (
          <a href={action.href} className="inline-block text-sm text-brand underline">
            {action.label}
          </a>
        ) : null}
      </StateCard>
    </main>
  );
}
