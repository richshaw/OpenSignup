import type { CatalogLocale } from '@/i18n/config';
import { homeLocaleAt } from '@/i18n/locale';
import { RootShell } from '../root-shell';

/**
 * The root layout at `/<code>`, for the home page and help in that language:
 * in that language, or English for the 404 it shows until the language ships
 * to `site`. A module of its own, importing neither page, so each page's
 * JavaScript stays its own.
 */
export function HomeLayout({ code, children }: { code: CatalogLocale; children: React.ReactNode }) {
  return <RootShell lang={homeLocaleAt(code) ?? 'en'}>{children}</RootShell>;
}
