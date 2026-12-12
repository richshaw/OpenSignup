import { SiteFooter } from '@/components/site-footer';
import { SiteHeader } from '@/components/site-header';
import type { CatalogLocale } from '@/i18n/config';

/**
 * The frame around the legal and help pages: site name, one text column,
 * footer. In `locale`: English for the legal pages, which aren't translated,
 * and the help pages' own language.
 */
export function PublicPageFrame({
  locale = 'en',
  children,
}: {
  locale?: CatalogLocale;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-[100svh] flex-col bg-surface text-ink">
      <SiteHeader locale={locale} />
      <main className="container-tight flex-1 pb-16 pt-4">
        <article className="space-y-6 text-[15px] leading-relaxed">{children}</article>
      </main>
      <SiteFooter locale={locale} />
    </div>
  );
}
