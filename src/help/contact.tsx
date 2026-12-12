import type { CatalogLocale } from '@/i18n/config';
import { getServerTranslator } from '@/i18n/server';
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from '@/lib/site-config';

export function HelpContact({ locale }: { locale: CatalogLocale }) {
  const t = getServerTranslator(locale, 'site.help');
  return (
    <p className="text-sm text-ink-muted">
      {t.rich('contact', {
        email: SUPPORT_EMAIL,
        link: (chunks) => (
          <a href={SUPPORT_MAILTO} className="text-brand underline">
            {chunks}
          </a>
        ),
      })}
    </p>
  );
}
